import {
  BuildId,
  ConfigHeaders,
  NextConfig,
  PrerenderManifest,
  RoutesManifest,
} from "config/index";
import { mergeVaryHeaders, parseSetCookieHeader } from "http/util";
import type { RewriteDefinition } from "types/next-types";
import type {
  InternalEvent,
  InternalResult,
  ResolvedRoute,
  RoutingResult,
} from "types/open-next";

import type { AssetResolver } from "types/overrides";
import { debug, error } from "../adapters/logger";
import {
  CACHE_CONTROL_HEADER,
  NO_STORE_CACHE_CONTROL,
  resolveCacheControl,
} from "../utils/cacheHeaders";
import { normalizePathEncoding } from "../utils/normalize-path";
import { emptyReadableStream } from "../utils/stream";
import { cacheInterceptor } from "./routing/cacheInterceptor";
import { getRequestLocale } from "./routing/i18n";
import {
  fixDataPage,
  getNextConfigHeaders,
  handleAllRewrites,
  handleFallbackFalse,
  handleRedirects,
} from "./routing/matcher";
import { handleMiddleware } from "./routing/middleware";
import {
  dynamicRouteMatcher,
  staticRouteMatcher,
} from "./routing/routeMatcher";
import { hasRouteParamPlaceholder } from "./routing/routeParamPlaceholder";
import { constructNextUrl, normalizeLocationHeader } from "./routing/util";

export const MIDDLEWARE_HEADER_PREFIX = "x-middleware-response-";
export const MIDDLEWARE_HEADER_PREFIX_LEN = MIDDLEWARE_HEADER_PREFIX.length;
export const INTERNAL_HEADER_PREFIX = "x-opennext-";
export const NEXT_CONFIG_HEADER_PREFIX = `${INTERNAL_HEADER_PREFIX}next-config-response-`;
export const NEXT_CONFIG_HEADER_PREFIX_LEN = NEXT_CONFIG_HEADER_PREFIX.length;
export const INTERNAL_HEADER_INITIAL_URL = `${INTERNAL_HEADER_PREFIX}initial-url`;
export const INTERNAL_HEADER_LOCALE = `${INTERNAL_HEADER_PREFIX}locale`;
export const INTERNAL_HEADER_RESOLVED_ROUTES = `${INTERNAL_HEADER_PREFIX}resolved-routes`;
export const INTERNAL_HEADER_REWRITE_STATUS_CODE = `${INTERNAL_HEADER_PREFIX}rewrite-status-code`;
export const INTERNAL_EVENT_REQUEST_ID = `${INTERNAL_HEADER_PREFIX}request-id`;

// Geolocation headers starting from Nextjs 15
// See https://github.com/vercel/vercel/blob/7714b1c/packages/functions/src/headers.ts
const geoHeaderToNextHeader = {
  "x-open-next-city": "x-vercel-ip-city",
  "x-open-next-country": "x-vercel-ip-country",
  "x-open-next-region": "x-vercel-ip-country-region",
  "x-open-next-latitude": "x-vercel-ip-latitude",
  "x-open-next-longitude": "x-vercel-ip-longitude",
};

// Those are internal headers from Next.js that should not be set by users
// We strip them for the incoming request - To be updated when Next.js adds new internal headers
// https://github.com/vercel/next.js/blob/ed1c6cc/packages/next/src/server/lib/server-ipc/utils.ts#L42-L53
// NOTE: Use lowercase format.
const NEXT_INTERNAL_HEADERS = [
  "x-middleware-rewrite",
  "x-middleware-redirect",
  "x-middleware-set-cookie",
  "x-middleware-skip",
  "x-middleware-override-headers",
  "x-middleware-next",
  "x-now-route-matches",
  "x-matched-path",
  "x-nextjs-data",
  "x-next-resume-state-length",
  "next-resume",
];

type RoutingResponseHeaders = Record<string, string | string[] | undefined>;

/**
 * Adds the `next.config` and middleware response headers to an event or result.
 *
 * On an event, each kind gets its own prefix so that the request handler can tell them apart (see
 * `splitRoutingHeaders`). On a result, the headers are the response and are not prefixed.
 *
 * `nextConfigHeaders` take precedence over `middlewareHeaders` on the response.
 *
 * On a result, the routing headers override the result headers unless `mergeHeadersPriority` is `"handler"`.
 * The `set-cookie` headers are merged instead, the cookies of the side that takes precedence come last.
 *
 * @param eventOrResult The event or result to add the headers to, its headers are mutated
 * @param nextConfigHeaders The response headers from the `next.config` `headers()`
 * @param middlewareHeaders The response headers set by the middleware
 * @param mergeHeadersPriority Whether the routing (`"middleware"`) or the result (`"handler"`) headers take precedence,
 *   only used for a result
 */
function applyResponseHeaders(
  eventOrResult: InternalEvent | InternalResult,
  nextConfigHeaders: RoutingResponseHeaders,
  middlewareHeaders: RoutingResponseHeaders,
  mergeHeadersPriority: "middleware" | "handler" = "middleware",
) {
  const isResult = isInternalResult(eventOrResult);
  const headers = eventOrResult.headers;
  const handlerPriority = isResult && mergeHeadersPriority === "handler";
  const handlerKeys = new Set(handlerPriority ? Object.keys(headers) : []);
  const resultVary = isResult ? headers.vary : undefined;
  const addHeaders = (source: RoutingResponseHeaders, keyPrefix: string) => {
    for (const [key, value] of Object.entries(source)) {
      if (
        !value ||
        (isResult && key === "set-cookie") ||
        handlerKeys.has(key)
      ) {
        continue;
      }
      headers[keyPrefix + key] = Array.isArray(value) ? value.join(",") : value;
    }
  };
  addHeaders(middlewareHeaders, isResult ? "" : MIDDLEWARE_HEADER_PREFIX);
  addHeaders(nextConfigHeaders, isResult ? "" : NEXT_CONFIG_HEADER_PREFIX);
  if (isResult) {
    // `Vary` is a list, the cached values must not be dropped by the routing ones (or the other way around)
    const routingVary = nextConfigHeaders.vary || middlewareHeaders.vary;
    if (resultVary !== undefined && routingVary) {
      headers.vary = mergeVaryHeaders(routingVary, resultVary) ?? resultVary;
    }
    // As for the other headers, the `next.config` cookies replace the middleware ones
    // (with `middlewareHeadersOverrideNextConfigHeaders`, `nextConfigHeaders` has no cookies when the middleware has).
    const routingCookies = parseSetCookieHeader(
      nextConfigHeaders["set-cookie"] || middlewareHeaders["set-cookie"],
    );
    if (routingCookies.length > 0) {
      const resultCookies = parseSetCookieHeader(headers["set-cookie"]);
      headers["set-cookie"] = handlerPriority
        ? [...routingCookies, ...resultCookies]
        : [...resultCookies, ...routingCookies];
    }
  }
}

type HeaderRecord = InternalEvent["headers"];

/**
 * Splits the headers of a routed event into the request and response headers.
 *
 * The routing adds the middleware and `next.config` response headers to the event with a prefix each (see
 * `applyResponseHeaders`). As in Next.js, both go on the response but only the middleware headers go on the request:
 * a `Content-Security-Policy` from `next.config` must not replace the one, holding the script nonce, that the
 * middleware set on the request.
 *
 * @param eventHeaders The headers of the routed event, not modified
 * @returns The headers to send to Next.js and the headers to set on the response
 */
export function splitRoutingHeaders(eventHeaders: HeaderRecord): {
  requestHeaders: HeaderRecord;
  responseHeaders: HeaderRecord;
} {
  const requestHeaders: HeaderRecord = {};
  const middlewareHeaders: HeaderRecord = {};
  const nextConfigHeaders: HeaderRecord = {};
  for (const [key, value] of Object.entries(eventHeaders)) {
    if (key.startsWith(MIDDLEWARE_HEADER_PREFIX)) {
      middlewareHeaders[key.slice(MIDDLEWARE_HEADER_PREFIX_LEN)] = value;
    } else if (key.startsWith(NEXT_CONFIG_HEADER_PREFIX)) {
      nextConfigHeaders[key.slice(NEXT_CONFIG_HEADER_PREFIX_LEN)] = value;
    } else {
      requestHeaders[key] = value;
    }
  }
  return {
    requestHeaders: { ...requestHeaders, ...middlewareHeaders },
    // The routing already dropped the `next.config` headers that must not take precedence.
    responseHeaders: { ...middlewareHeaders, ...nextConfigHeaders },
  };
}

/**
 * Returns which of the routing or the handler headers take precedence on a cache-interception result.
 *
 * `dangerous.headersAndCookiesPriority` receives the same event as on the server path (see `requestHandler`):
 * the request headers with the middleware response headers applied.
 *
 * @param event The routed event, not modified
 * @param nextConfigHeaders The response headers from the `next.config` `headers()`
 * @param middlewareHeaders The response headers set by the middleware
 * @returns The priority, `"middleware"` when `headersAndCookiesPriority` is not configured
 */
function getMergeHeadersPriority(
  event: InternalEvent,
  nextConfigHeaders: RoutingResponseHeaders,
  middlewareHeaders: RoutingResponseHeaders,
): "middleware" | "handler" {
  const getPriority =
    globalThis.openNextConfig.dangerous?.headersAndCookiesPriority;
  if (!getPriority) {
    return "middleware";
  }
  const routedEvent = { ...event, headers: { ...event.headers } };
  applyResponseHeaders(routedEvent, nextConfigHeaders, middlewareHeaders);
  routedEvent.headers = splitRoutingHeaders(routedEvent.headers).requestHeaders;
  return getPriority(routedEvent);
}

/**
 * Applies routing rules and middleware to an incoming request.
 *
 * The pathname is normalized first: dot segments are resolved, the percent-encoded unreserved
 * characters are decoded (e.g. `%61` -> `a`) and the other escapes are uppercased (e.g. `%c3` -> `%C3`).
 * Routing errors fall back to the Next.js 500 page.
 *
 * @param initialEvent The incoming request to normalize and route
 * @param options Optional asset resolver for public files
 * @returns A response or the resolved request and routing metadata
 * @throws {TypeError} If an invalid request URL prevents constructing the 500 page URL
 */
export default async function routingHandler(
  initialEvent: InternalEvent,
  { assetResolver }: { assetResolver?: AssetResolver },
): Promise<InternalResult | RoutingResult> {
  let event = initialEvent;
  // Keep the pre-rewrite page path for locale selection. Until fixDataPage
  // succeeds, the error handler only has the original request.
  let pageEvent = event;
  try {
    // Route on the normalized pathname: dot segments are resolved by `URL` (including `%2e`),
    // then the percent-encoding is normalized, so that the middleware, the `next.config` routes
    // and Next.js all match the same pathname.
    const { origin, pathname } = new URL(event.url);
    const normalizedPath = normalizePathEncoding(pathname);
    if (normalizedPath !== event.rawPath) {
      // The converters append the query after the raw path, even when it contains a `#`
      const queryIndex = event.url.indexOf("?");
      event = {
        ...event,
        rawPath: normalizedPath,
        url: `${origin}${normalizedPath}${queryIndex === -1 ? "" : event.url.slice(queryIndex)}`,
      };
    }

    // Add Next geo headers
    for (const [openNextGeoName, nextGeoName] of Object.entries(
      geoHeaderToNextHeader,
    )) {
      const value = event.headers[openNextGeoName];
      if (value) {
        event.headers[nextGeoName] = value;
      }
    }

    // First we remove internal headers
    // We don't want to allow users to set these headers
    for (const key of Object.keys(event.headers)) {
      const lowerCaseKey = key.toLowerCase();
      if (
        lowerCaseKey.startsWith(INTERNAL_HEADER_PREFIX) ||
        lowerCaseKey.startsWith(MIDDLEWARE_HEADER_PREFIX) ||
        NEXT_INTERNAL_HEADERS.includes(lowerCaseKey)
      ) {
        delete event.headers[key];
      }
    }

    let nextConfigHeaders: RoutingResponseHeaders = getNextConfigHeaders(
      event,
      ConfigHeaders,
    );

    let eventOrResult = fixDataPage(event, BuildId);

    if (isInternalResult(eventOrResult)) {
      return eventOrResult;
    }
    pageEvent = eventOrResult;

    // `fixDataPage` can leave a dot segment (e.g. `/_next/data/<buildId>/page/...json` is `/page/..`).
    // The middleware and `redirects` match the rawPath while later steps use the URL pathname:
    // refuse the request when they differ.
    if (eventOrResult.rawPath !== new URL(eventOrResult.url).pathname) {
      return {
        type: eventOrResult.type,
        statusCode: 404,
        body: emptyReadableStream(),
        headers: {
          "cache-control": NO_STORE_CACHE_CONTROL,
        },
        isBase64Encoded: false,
      };
    }

    const redirect = handleRedirects(eventOrResult, RoutesManifest.redirects);
    if (redirect) {
      // We need to encode the value in the Location header to make sure it is valid according to RFC
      redirect.headers.Location = normalizeLocationHeader(
        redirect.headers.Location as string,
        event.url,
        true,
      );
      debug("redirect", redirect);
      return redirect;
    }
    const middlewareEventOrResult = await handleMiddleware(
      eventOrResult,
      // We need to pass the initial search without any decoding
      // TODO: we'd need to refactor InternalEvent to include the initial querystring directly
      // Should be done in another PR because it is a breaking change
      new URL(event.url).search,
    );
    if (isInternalResult(middlewareEventOrResult)) {
      return middlewareEventOrResult;
    }

    const middlewareHeadersPrioritized =
      globalThis.openNextConfig.dangerous
        ?.middlewareHeadersOverrideNextConfigHeaders ?? false;

    const middlewareHeaders: RoutingResponseHeaders =
      middlewareEventOrResult.responseHeaders ?? {};

    if (middlewareHeadersPrioritized) {
      // Both are keyed by lowercase name.
      nextConfigHeaders = Object.fromEntries(
        Object.entries(nextConfigHeaders).filter(
          ([key]) => !Object.hasOwn(middlewareHeaders, key),
        ),
      );
    }

    let isExternalRewrite = middlewareEventOrResult.isExternalRewrite ?? false;
    eventOrResult = middlewareEventOrResult;

    // Next.js checks after each `afterFiles` and `fallback` match whether the
    // rewritten path resolves to something it can serve, stopping the phase as
    // soon as it does. `beforeFiles` rewrites chain unconditionally.
    // See https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/server/lib/router-utils/resolve-routes.ts#L934-L946
    const applyCheckedRewrites = async (
      currentEvent: InternalEvent,
      rewrites: RewriteDefinition[],
    ) => {
      let assetResult: InternalResult | undefined;
      const rewrite = await handleAllRewrites(
        currentEvent,
        rewrites,
        async (rewritten) => {
          if (isNextImageRoute(rewritten.rawPath)) {
            return true;
          }
          assetResult = await assetResolver?.maybeGetAssetResult?.(rewritten);
          if (assetResult) {
            return true;
          }
          return matchesRoute(rewritten);
        },
      );
      if (assetResult) {
        applyResponseHeaders(assetResult, nextConfigHeaders, middlewareHeaders);
      }
      return { ...rewrite, assetResult };
    };

    if (!isExternalRewrite) {
      // `beforeFiles` rewrites chain unconditionally until an external rewrite.
      const beforeRewrite = await handleAllRewrites(
        eventOrResult,
        RoutesManifest.rewrites.beforeFiles,
      );
      eventOrResult = beforeRewrite.internalEvent;
      isExternalRewrite = beforeRewrite.isExternalRewrite;
      // Check for matching public files after `beforeFiles` rewrites (Next.js
      // checks `/_next/image` before public files).
      // See:
      // - https://nextjs.org/docs/app/api-reference/file-conventions/middleware#execution-order
      // - https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites
      if (!isExternalRewrite && !isNextImageRoute(eventOrResult.rawPath)) {
        const assetResult =
          await assetResolver?.maybeGetAssetResult?.(eventOrResult);
        if (assetResult) {
          applyResponseHeaders(
            assetResult,
            nextConfigHeaders,
            middlewareHeaders,
          );
          return assetResult;
        }
      }
    }

    if (
      RoutesManifest.rewrites.afterFiles.length > 0 &&
      !(
        isExternalRewrite ||
        isNextImageRoute(eventOrResult.rawPath) ||
        staticRouteMatcher(eventOrResult.rawPath).length > 0
      )
    ) {
      // `afterFiles` rewrites run when no public file, image route, or static route matched.
      const afterRewrite = await applyCheckedRewrites(
        eventOrResult,
        RoutesManifest.rewrites.afterFiles,
      );
      if (afterRewrite.assetResult) {
        return afterRewrite.assetResult;
      }
      eventOrResult = afterRewrite.internalEvent;
      isExternalRewrite = afterRewrite.isExternalRewrite;
    }

    if (
      RoutesManifest.rewrites.fallback.length > 0 &&
      !(
        isExternalRewrite ||
        isNextImageRoute(eventOrResult.rawPath) ||
        matchesRoute(eventOrResult)
      )
    ) {
      // `fallback` rewrites run when no public file, image route, static route, or servable dynamic route matched.
      const fallbackRewrite = await applyCheckedRewrites(
        eventOrResult,
        RoutesManifest.rewrites.fallback,
      );
      if (fallbackRewrite.assetResult) {
        return fallbackRewrite.assetResult;
      }
      eventOrResult = fallbackRewrite.internalEvent;
      isExternalRewrite = fallbackRewrite.isExternalRewrite;
    }

    let isISR = false;
    // Run `handleFallbackFalse` after all rewrite phases so an unpregenerated
    // `fallback: false` path can still match a `fallback` rewrite, and so a
    // `fallback` rewrite to a `fallback: false` or prerendered route gets its
    // final 404 / `isISR` status.
    if (!isExternalRewrite) {
      const fallbackResult = handleFallbackFalse(
        eventOrResult,
        PrerenderManifest,
      );
      eventOrResult = fallbackResult.event;
      isISR = fallbackResult.isISR;
    }

    // Resolve against the final internal pathname after every rewrite phase.
    // These ordered matches are also the authoritative cache owner candidates.
    let resolvedRoutes: ResolvedRoute[] = [
      ...staticRouteMatcher(eventOrResult.rawPath),
      ...dynamicRouteMatcher(eventOrResult.rawPath),
    ];

    // Show the 404 page when no route matched after all rewrite phases, or when
    // the resolved path still contains an unreplaced dynamic segment placeholder.
    if (
      !(
        isExternalRewrite ||
        isNextImageRoute(eventOrResult.rawPath) ||
        resolvedRoutes.length > 0
      ) ||
      // Next.js versions before 16.4.5 treat a param whose value is its placeholder (e.g. `[slug]`) as unresolved.
      // Next.js receives both the rawPath and the URL pathname, which is normalized (e.g. dot segments).
      (!isExternalRewrite &&
        [eventOrResult.rawPath, new URL(eventOrResult.url).pathname].some(
          hasRouteParamPlaceholder,
        ))
    ) {
      resolvedRoutes = [];
      eventOrResult = {
        ...eventOrResult,
        rawPath: "/404",
        url: constructNextUrl(eventOrResult.url, "/404"),
        headers: {
          ...eventOrResult.headers,
          "x-middleware-response-cache-control": NO_STORE_CACHE_CONTROL,
        },
      };
    }

    if (
      globalThis.openNextConfig.dangerous?.enableCacheInterception &&
      !isExternalRewrite &&
      !isInternalResult(eventOrResult)
    ) {
      debug("Cache interception enabled");
      const interceptedEvent = eventOrResult;
      eventOrResult = await cacheInterceptor(interceptedEvent, resolvedRoutes);
      if (isInternalResult(eventOrResult)) {
        const cachedPolicy = eventOrResult.headers[CACHE_CONTROL_HEADER];
        applyResponseHeaders(
          eventOrResult,
          nextConfigHeaders,
          middlewareHeaders,
          getMergeHeadersPriority(
            interceptedEvent,
            nextConfigHeaders,
            middlewareHeaders,
          ),
        );
        // The routing headers never remove the cached `cache-control`
        if (cachedPolicy !== undefined) {
          eventOrResult.headers[CACHE_CONTROL_HEADER] = resolveCacheControl(
            cachedPolicy,
            eventOrResult.headers[CACHE_CONTROL_HEADER],
          );
        }
        return eventOrResult;
      }
    }

    // We apply the response headers last
    applyResponseHeaders(eventOrResult, nextConfigHeaders, middlewareHeaders);

    debug("resolvedRoutes", resolvedRoutes);

    return {
      internalEvent: eventOrResult,
      isExternalRewrite,
      origin: false,
      isISR,
      resolvedRoutes,
      initialURL: event.url,
      locale: getRequestLocale(pageEvent, eventOrResult.rawPath),
      rewriteStatusCode: middlewareEventOrResult.rewriteStatusCode,
    };
  } catch (e) {
    error("Error in routingHandler", e);
    // In case of an error, we want to return the 500 page from Next.js
    return {
      internalEvent: {
        type: "core",
        method: "GET",
        rawPath: "/500",
        url: constructNextUrl(event.url, "/500"),
        headers: {
          ...event.headers,
        },
        query: event.query,
        cookies: event.cookies,
        remoteAddress: event.remoteAddress,
      },
      isExternalRewrite: false,
      origin: false,
      isISR: false,
      resolvedRoutes: [],
      initialURL: event.url,
      locale: getRequestLocale(pageEvent, pageEvent.rawPath),
    };
  }
}

/**
 * Returns whether the event resolves to a static or dynamic Next.js route.
 *
 * A dynamic route with `fallback: false` that is not pregenerated resolves to
 * nothing, so rewrite evaluation can keep going and a later rule can still win.
 *
 * @param event The internal request event
 * @returns Whether a static or servable dynamic route matches the event
 */
function matchesRoute(event: InternalEvent): boolean {
  return (
    staticRouteMatcher(event.rawPath).length > 0 ||
    (dynamicRouteMatcher(event.rawPath).length > 0 &&
      handleFallbackFalse(event, PrerenderManifest).event === event)
  );
}

/**
 * Returns whether the path targets the Next.js image optimizer.
 *
 * Matches `${basePath}/_next/image` with an optional trailing slash, mirroring
 * Next.js's filesystem check.
 *
 * @param path The request pathname
 * @returns Whether the path targets `/_next/image` (with the configured `basePath`, if any)
 */
function isNextImageRoute(path: string): boolean {
  const imagePath = `${NextConfig.basePath ?? ""}/_next/image`;
  return path === imagePath || path === `${imagePath}/`;
}

/**
 * @param eventOrResult
 * @returns Whether the event is an instance of `InternalResult`
 */
function isInternalResult(
  eventOrResult: InternalEvent | InternalResult,
): eventOrResult is InternalResult {
  return eventOrResult != null && "statusCode" in eventOrResult;
}
