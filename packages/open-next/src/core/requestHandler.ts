import { AsyncLocalStorage } from "node:async_hooks";

import type { OpenNextNodeResponse } from "http/index.js";
import { IncomingMessage } from "http/index.js";
import type {
  InternalEvent,
  InternalResult,
  ResolvedRoute,
  RoutingResult,
} from "types/open-next";
import { runWithOpenNextRequestContext } from "utils/promise";
import { compareSemver } from "utils/semver";

import { NextConfig } from "config/index";
import type { OpenNextHandlerOptions } from "types/overrides";
import {
  FALLBACK_SHELL_REVALIDATION_PARAM,
  PRERENDER_REVALIDATE_HEADER,
  hasPreviewModeCookie,
} from "utils/cacheHeaders";
import { debug, error } from "../adapters/logger";
import { patchAsyncStorage } from "./patchAsyncStorage";
import { getRouteMatchMetadata } from "./routeMatchMetadata";
import {
  constructNextUrl,
  convertRes,
  convertToQuery,
  createServerResponse,
  isISRRevalidationRequest,
} from "./routing/util";
import routingHandler, {
  INTERNAL_EVENT_REQUEST_ID,
  INTERNAL_HEADER_REWRITE_STATUS_CODE,
  INTERNAL_HEADER_INITIAL_URL,
  INTERNAL_HEADER_RESOLVED_ROUTES,
  splitRoutingHeaders,
} from "./routingHandler";
import { requestHandler, setNextjsPrebundledReact } from "./util";

type HeaderRecord = InternalEvent["headers"];

// This is used to identify requests in the cache
globalThis.__openNextAls = new AsyncLocalStorage();

//#override patchAsyncStorage
patchAsyncStorage();
//#endOverride

export async function openNextHandler(
  _internalEvent: InternalEvent,
  options?: OpenNextHandlerOptions,
): Promise<InternalResult> {
  const isISRRevalidation = isISRRevalidationRequest(_internalEvent.headers);
  const { internalEvent, isFallbackShellRevalidation } =
    takeFallbackShellRevalidationParam(_internalEvent, isISRRevalidation);
  const initialHeaders = internalEvent.headers;
  // We only use the requestId header if we are using an external middleware
  // This is to ensure that no one can spoof the requestId
  // When using an external middleware, we always assume that headers cannot be spoofed
  const requestId = globalThis.openNextConfig.middleware?.external
    ? internalEvent.headers[INTERNAL_EVENT_REQUEST_ID]
    : Math.random().toString(36);
  // We run everything in the async local storage context so that it is available in the middleware as well as in NextServer
  return runWithOpenNextRequestContext(
    {
      isISRRevalidation,
      waitUntil: options?.waitUntil,
      requestId,
    },
    async () => {
      const store = globalThis.__openNextAls.getStore();
      if (store && isFallbackShellRevalidation) {
        store.isFallbackShellRevalidation = true;
      }
      await globalThis.__next_route_preloader("waitUntil");
      if (initialHeaders["x-forwarded-host"]) {
        initialHeaders.host = initialHeaders["x-forwarded-host"];
      }
      const requestStore = globalThis.__openNextAls.getStore();
      if (requestStore) {
        // Used by `res.revalidate()`, see `core/revalidate.ts`
        requestStore.host = initialHeaders.host;
      }
      debug("internalEvent", internalEvent);

      // These 3 will get overwritten by the routing handler if not using an external middleware
      const internalHeaders = {
        initialPath:
          initialHeaders[INTERNAL_HEADER_INITIAL_URL] ?? internalEvent.rawPath,
        resolvedRoutes: initialHeaders[INTERNAL_HEADER_RESOLVED_ROUTES]
          ? JSON.parse(initialHeaders[INTERNAL_HEADER_RESOLVED_ROUTES])
          : ([] as ResolvedRoute[]),
        rewriteStatusCode: Number.parseInt(
          initialHeaders[INTERNAL_HEADER_REWRITE_STATUS_CODE],
        ),
      };

      let routingResult: InternalResult | RoutingResult = {
        internalEvent,
        isExternalRewrite: false,
        origin: false,
        isISR: false,
        initialURL: internalEvent.url,
        ...internalHeaders,
      };

      //#override withRouting
      routingResult = await routingHandler(internalEvent, {
        assetResolver: globalThis.assetResolver,
      });
      //#endOverride

      // The headers of a result are not prefixed, they are the response headers.
      let requestHeaders: HeaderRecord = {};
      let overwrittenResponseHeaders: HeaderRecord = {};
      if (!("type" in routingResult)) {
        const split = splitRoutingHeaders(routingResult.internalEvent.headers);
        requestHeaders = split.requestHeaders;
        overwrittenResponseHeaders = split.responseHeaders;
        if (isFallbackShellRevalidation) {
          // Without the preview mode id, Next.js does not handle the request as an on-demand
          // revalidation of the requested path: it serves the path from the fallback shell, which
          // it prerenders as the cache adapter reports a miss.
          const { [PRERENDER_REVALIDATE_HEADER]: _, ...headers } =
            requestHeaders;
          requestHeaders = headers;
        }
        routingResult = {
          ...routingResult,
          internalEvent: {
            ...routingResult.internalEvent,
            headers: requestHeaders,
          },
        };
      }

      if (
        "isExternalRewrite" in routingResult &&
        routingResult.isExternalRewrite === true
      ) {
        try {
          routingResult = await globalThis.proxyExternalRequest.proxy(
            routingResult.internalEvent,
          );
        } catch (e) {
          error("External request failed.", e);
          routingResult = {
            internalEvent: {
              type: "core",
              rawPath: "/500",
              method: "GET",
              headers: {},
              url: constructNextUrl(internalEvent.url, "/500"),
              query: {},
              cookies: {},
              remoteAddress: "",
            },
            // On error we need to rewrite to the 500 page which is an internal rewrite
            isExternalRewrite: false,
            isISR: false,
            origin: false,
            initialURL: internalEvent.url,
            resolvedRoutes: [{ route: "/500", type: "page" }],
          };
        }
      }

      if ("type" in routingResult) {
        // response is used only in the streaming case
        if (options?.streamCreator) {
          const response = createServerResponse(
            {
              internalEvent,
              isExternalRewrite: false,
              isISR: false,
              resolvedRoutes: [],
              origin: false,
              initialURL: internalEvent.url,
            },
            routingResult.headers,
            options.streamCreator,
          );
          response.statusCode = routingResult.statusCode;
          response.flushHeaders();
          const [bodyToConsume, bodyToReturn] = routingResult.body.tee();
          for await (const chunk of bodyToConsume) {
            response.write(chunk);
          }
          response.end();
          routingResult.body = bodyToReturn;
        }
        return routingResult;
      }

      const preprocessedEvent = routingResult.internalEvent;
      debug("preprocessedEvent", preprocessedEvent);
      const { search, pathname, hash } = new URL(preprocessedEvent.url);
      const reqProps = {
        method: preprocessedEvent.method,
        url: `${pathname}${search}${hash}`,
        //WORKAROUND: We pass this header to the serverless function to mimic a prefetch request which will not trigger revalidation since we handle revalidation differently
        // There is 3 way we can handle revalidation:
        // 1. We could just let the revalidation go as normal, but due to race conditions the revalidation will be unreliable
        // 2. We could alter the lastModified time of our cache to make next believe that the cache is fresh, but this could cause issues with stale data since the cdn will cache the stale data as if it was fresh
        // 3. OUR CHOICE: We could pass a purpose prefetch header to the serverless function to make next believe that the request is a prefetch request and not trigger revalidation (This could potentially break in the future if next changes the behavior of prefetch requests)
        headers: {
          ...requestHeaders,
          //#override appendPrefetch
          purpose: "prefetch",
          //#endOverride
        },
        body: preprocessedEvent.body,
        remoteAddress: preprocessedEvent.remoteAddress,
      };

      const mergeHeadersPriority = globalThis.openNextConfig.dangerous
        ?.headersAndCookiesPriority
        ? globalThis.openNextConfig.dangerous.headersAndCookiesPriority(
            preprocessedEvent,
          )
        : "middleware";
      if (store) {
        store.mergeHeadersPriority = mergeHeadersPriority;
        store.keepsNoStoreCacheControl =
          hasPreviewModeCookie(preprocessedEvent.headers.cookie) ||
          isApiRoute(routingResult.resolvedRoutes[0]);
      }

      const req = new IncomingMessage(reqProps);
      const res = createServerResponse(
        routingResult,
        overwrittenResponseHeaders,
        options?.streamCreator,
      );

      await processRequest(req, res, routingResult);

      const {
        statusCode,
        headers: responseHeaders,
        isBase64Encoded,
        body,
      } = convertRes(res);

      const internalResult = {
        type: internalEvent.type,
        statusCode,
        headers: responseHeaders,
        body,
        isBase64Encoded,
      };

      return internalResult;
    },
  );
}

/**
 * Takes the fallback shell revalidation param out of a request.
 *
 * The param is removed from every request so that it never reaches the page. It only marks a
 * fallback shell revalidation on a verified ISR revalidation request.
 *
 * @param internalEvent The incoming request
 * @param isISRRevalidation Whether the request is a verified ISR revalidation
 * @returns The request without the param, and whether it is a fallback shell revalidation
 */
export function takeFallbackShellRevalidationParam(
  internalEvent: InternalEvent,
  isISRRevalidation: boolean,
): { internalEvent: InternalEvent; isFallbackShellRevalidation: boolean } {
  if (!(FALLBACK_SHELL_REVALIDATION_PARAM in internalEvent.query)) {
    return { internalEvent, isFallbackShellRevalidation: false };
  }
  const { [FALLBACK_SHELL_REVALIDATION_PARAM]: value, ...query } =
    internalEvent.query;
  const url = new URL(internalEvent.url);
  url.searchParams.delete(FALLBACK_SHELL_REVALIDATION_PARAM);
  return {
    internalEvent: { ...internalEvent, url: url.href, query },
    isFallbackShellRevalidation: isISRRevalidation && value === "1",
  };
}

/**
 * Applies routing metadata and invokes the Next.js request handler.
 *
 * @param req The request passed to Next.js
 * @param res The response populated by Next.js
 * @param routingResult The resolved OpenNext route and request metadata
 * @return A promise that resolves after Next.js handles the request
 */
async function processRequest(
  req: IncomingMessage,
  res: OpenNextNodeResponse,
  routingResult: RoutingResult,
) {
  // @ts-ignore
  // Next.js doesn't parse body if the property exists
  // https://github.com/dougmoscrop/serverless-http/issues/227
  delete req.body;

  // Here we try to apply as much request metadata as possible
  // We apply every metadata from `resolve-routes` https://github.com/vercel/next.js/blob/916f105b97211de50f8580f0b39c9e7c60de4886/packages/next/src/server/lib/router-utils/resolve-routes.ts
  // and `router-server` https://github.com/vercel/next.js/blob/916f105b97211de50f8580f0b39c9e7c60de4886/packages/next/src/server/lib/router-server.ts
  const initialURL = new URL(
    // We always assume that only the routing layer can set this header.
    routingResult.internalEvent.headers[INTERNAL_HEADER_INITIAL_URL] ??
      routingResult.initialURL,
  );
  let invokeStatus: number | undefined;
  if (routingResult.internalEvent.rawPath === "/500") {
    invokeStatus = 500;
  } else if (routingResult.internalEvent.rawPath === "/404") {
    invokeStatus = 404;
  }
  const requestMetadata = {
    isNextDataReq: routingResult.internalEvent.query.__nextDataReq === "1",
    initURL: routingResult.initialURL,
    initQuery: convertToQuery(initialURL.search),
    initProtocol: initialURL.protocol,
    defaultLocale: NextConfig.i18n?.defaultLocale,
    locale: routingResult.locale,
    middlewareInvoke: false,
    // By setting invokePath and invokeQuery we can bypass some of the routing logic in Next.js
    invokePath: routingResult.internalEvent.rawPath,
    invokeQuery: routingResult.internalEvent.query,
    // invokeStatus is only used for error pages
    invokeStatus,
  };

  try {
    //#override applyNextjsPrebundledReact
    setNextjsPrebundledReact(routingResult.internalEvent.rawPath);
    //#endOverride

    // Next Server
    // TODO: only enable this on Next 15.4+
    // We need to set the pathname to the data request path
    //#override setInitialURL
    // `invokeQuery` carries destination query values for server APIs, while
    // `req.url` remains the browser-visible URL used by the App Router state.
    req.url = initialURL.pathname + initialURL.search;
    //#endOverride

    await requestHandler(requestMetadata)(req, res);
  } catch (e: any) {
    // This might fail when using bundled next, importing won't do the trick either
    if (e.constructor.name === "NoFallbackError") {
      await handleNoFallbackError(req, res, routingResult, requestMetadata);
    } else {
      error("NextJS request failed.", e);
      await tryRenderError("500", res, routingResult.internalEvent);
    }
  }
}

/**
 * Identifies API handlers from the route selected after rewrites.
 *
 * Next.js never sets its dynamic default `Cache-Control` on those, so a `NO_STORE_CACHE_CONTROL`
 * value there is explicit.
 *
 * @param match The selected route candidate, if known
 * @return Whether the candidate is an App Router route handler or a Pages API route
 */
function isApiRoute(match: ResolvedRoute | undefined): boolean {
  return (
    match?.type === "route" ||
    (match?.type === "page" &&
      (match.route === "/api" || match.route.startsWith("/api/")))
  );
}

// Rendering attempts (including the initial one) when falling through `fallback: false` routes.
// The Next.js router server allows `handleIndex` 0..5 (`if (handleIndex > 5)`) since 13.4.13.
const MAX_RENDER_ATTEMPTS = 6;

/**
 * Renders the next resolved route after a `fallback: false` route threw a `NoFallbackError`.
 *
 * Mirrors the Next.js router server, which retries the next matching route:
 * - Up to six attempts are made, including the initial render, before rendering a 500.
 * - A 404 is rendered when no route candidate is left.
 * - Another `NoFallbackError` retries the following candidate, any other error renders a 500.
 *
 * Next.js 16.4+ only renders the most specific route unless the route to render is passed as a
 * `match` request meta (see `getRouteMatchMetadata`). A 400 is rendered when the params of that
 * match can't be decoded, like Next.js does for a `DecodeError`. Older versions select the route
 * from `invokeOutput` and receive exactly the same metadata as before.
 *
 * Errors are rendered as responses, this function does not throw.
 *
 * @param req The request reused for each rendering attempt
 * @param res The response populated by Next.js
 * @param routingResult The ordered route candidates and internal request
 * @param metadata The request metadata of the initial attempt, mutated by Next.js (i.e. it contains the stale `match`)
 * @param index The next candidate index, counting the initial render as index 0
 * @return A promise that resolves after rendering a route or an error response
 */
export async function handleNoFallbackError(
  req: IncomingMessage,
  res: OpenNextNodeResponse,
  routingResult: RoutingResult,
  metadata: Record<string, unknown>,
  index = 1,
) {
  if (index >= MAX_RENDER_ATTEMPTS) {
    await tryRenderError("500", res, routingResult.internalEvent);
    return;
  }
  if (index >= routingResult.resolvedRoutes.length) {
    await tryRenderError("404", res, routingResult.internalEvent);
    return;
  }
  const route = routingResult.resolvedRoutes[index].route;
  try {
    // Skip the call itself on older versions: decoding here can change their error handling.
    let routeMatchMetadata = {};
    if (compareSemver(globalThis.nextVersion, ">=", "16.4.0")) {
      try {
        routeMatchMetadata = getRouteMatchMetadata(
          route,
          routingResult.internalEvent.rawPath,
        );
      } catch (e) {
        // Only match decoding is a bad request; rendering errors still use the 500 path.
        if (!(e instanceof URIError)) {
          throw e;
        }
        await tryRenderError("400", res, routingResult.internalEvent);
        return;
      }
    }
    await requestHandler({
      ...routingResult,
      invokeOutput: route,
      ...metadata,
      // Must come after `metadata` to override the stale `match` of the previous attempt.
      ...routeMatchMetadata,
    })(req, res);
  } catch (e: any) {
    if (e.constructor.name === "NoFallbackError") {
      await handleNoFallbackError(req, res, routingResult, metadata, index + 1);
    } else {
      error("NextJS request failed.", e);
      await tryRenderError("500", res, routingResult.internalEvent);
    }
  }
}

/**
 * Renders a Next.js error response with fresh request metadata.
 *
 * Falls back to a JSON 500 response if rendering the error page fails.
 *
 * @param type The HTTP error status to render
 * @param res The response populated by Next.js
 * @param internalEvent The request supplying headers, body, and remote address
 * @return A promise that resolves after writing the error response
 */
async function tryRenderError(
  type: "400" | "404" | "500",
  res: OpenNextNodeResponse,
  internalEvent: InternalEvent,
) {
  try {
    const _req = new IncomingMessage({
      method: "GET",
      url: `/${type}`,
      headers: internalEvent.headers,
      body: internalEvent.body,
      remoteAddress: internalEvent.remoteAddress,
    });
    // Bypass route matching and directly render the requested error response.
    const requestMetadata = {
      // By setting invokePath and invokeQuery we can bypass some of the routing logic in Next.js
      invokePath: `/${type}`,
      invokeStatus: Number(type),
      middlewareInvoke: false,
    };
    await requestHandler(requestMetadata)(_req, res);
  } catch (e) {
    error("NextJS request failed.", e);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify(
        {
          message: "Server failed to respond.",
          details: e,
        },
        null,
        2,
      ),
    );
  }
}
