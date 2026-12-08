import type { ReadableStream } from "node:stream/web";

import {
  FunctionsConfigManifest,
  MiddlewareManifest,
  NextConfig,
  PrerenderManifest,
} from "config/index.js";
import { parseSetCookieHeader } from "http/util.js";
import type {
  InternalEvent,
  InternalResult,
  MiddlewareEvent,
} from "types/open-next.js";
import { ISR_HEADER, PRERENDER_REVALIDATE_HEADER } from "utils/cacheHeaders.js";
import { emptyReadableStream } from "utils/stream.js";

import { getQueryFromSearchParams } from "../../overrides/converters/utils.js";
import { localizePath } from "./i18n/index.js";
import {
  convertBodyToReadableStream,
  getMiddlewareMatch,
  isExternal,
  normalizeLocationHeader,
} from "./util.js";

const middlewareManifest = MiddlewareManifest;
const functionsConfigManifest = FunctionsConfigManifest;

const middleMatch = getMiddlewareMatch(
  middlewareManifest,
  functionsConfigManifest,
);

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

// Internal header set by `NextResponse` when `response.cookies` is modified.
const MIDDLEWARE_SET_COOKIE_HEADER = "x-middleware-set-cookie";

type Middleware = (request: Request) => Response | Promise<Response>;
type MiddlewareLoader = () => Promise<{ default: Middleware }>;

function defaultMiddlewareLoader() {
  // @ts-expect-error - This is bundled
  return import("./middleware.mjs");
}

/**
 * Runs matching Next.js middleware and applies its routing result.
 *
 * With i18n, a path without a locale is matched with both the default locale, as in Next.js,
 * and the locale preferred by the visitor, which is the one of the URL passed to the middleware.
 *
 * Middleware request-header overrides are normalized and filtered to Next.js's allowlist.
 *
 * Next.js internal headers are never exposed on the response.
 * `x-middleware-set-cookie` is only forwarded on the request headers of the returned `MiddlewareEvent`,
 * regardless of the allowlist.
 *
 * A response with a redirect status and a `location` header is returned as a redirect,
 * even for `NextResponse.next()` or an internal `NextResponse.rewrite()`, as in Next.js.
 * A non-200 status on `NextResponse.next()` or an internal `NextResponse.rewrite()` is
 * preserved in `rewriteStatusCode`.
 *
 * @param internalEvent The internal request event.
 * @param initialSearch The initial query string received by the handler.
 * @param middlewareLoader The middleware loader, overridden by unit tests.
 * @return The middleware-adjusted event or a terminal middleware response.
 * @throws When middleware loading, execution, or response processing fails.
 */
export async function handleMiddleware(
  internalEvent: InternalEvent,
  initialSearch: string,
  middlewareLoader: MiddlewareLoader = defaultMiddlewareLoader,
): Promise<MiddlewareEvent | InternalResult> {
  const headers = internalEvent.headers;

  // We bypass the middleware if the request is internal
  // We should only do that if the request has the correct `x-prerender-revalidate` header
  // The `x-prerender-revalidate` header is set at build time and should be safe to trust
  if (
    headers[ISR_HEADER] &&
    headers[PRERENDER_REVALIDATE_HEADER] ===
      PrerenderManifest?.preview?.previewModeId
  )
    return internalEvent;

  // Localized with the preferred locale and passed to the middleware.
  const normalizedPath = localizePath(internalEvent);
  // Next.js matches with the default locale; the preferred one is also tried as later routing uses it.
  const matchPaths = new Set([
    normalizedPath,
    localizePath(internalEvent, "default"),
  ]);
  const hasMatch = [...matchPaths].some((path) => {
    let decodedPath: string | undefined;
    try {
      decodedPath = decodeURIComponent(path);
    } catch {
      // An invalid encoding cannot provide a decoded pathname to match.
    }
    // Next.js also tries the decoded pathname for matching, while preserving the
    // encoded pathname in the request passed to middleware.
    return middleMatch.some(
      (r) => r.test(path) || (decodedPath !== undefined && r.test(decodedPath)),
    );
  });
  if (!hasMatch) return internalEvent;

  const initialUrl = new URL(normalizedPath, internalEvent.url);
  initialUrl.search = initialSearch;
  const url = initialUrl.href;

  const middleware = await middlewareLoader();

  const result: Response = await middleware.default({
    // `geo` is pre Next 15.
    geo: {
      // The city name is percent-encoded.
      // See https://github.com/vercel/vercel/blob/4cb6143/packages/functions/src/headers.ts#L94C19-L94C37
      city: decodeURIComponent(headers["x-open-next-city"]),
      country: headers["x-open-next-country"],
      region: headers["x-open-next-region"],
      latitude: headers["x-open-next-latitude"],
      longitude: headers["x-open-next-longitude"],
    },
    headers,
    method: internalEvent.method || "GET",
    nextConfig: {
      basePath: NextConfig.basePath,
      i18n: NextConfig.i18n,
      trailingSlash: NextConfig.trailingSlash,
    },
    url,
    body: convertBodyToReadableStream(internalEvent.method, internalEvent.body),
  } as unknown as Request);
  const statusCode = result.status;

  /* Apply override headers from middleware
    NextResponse.next({
      request: {
        headers: new Headers(request.headers),
      }
    })
    Nextjs will set `x-middleware-override-headers` as a comma separated list of keys.
    All the keys will be prefixed with `x-middleware-request-<key>`

    We can delete `x-middleware-override-headers` and check if the key starts with
    x-middleware-request- to set the req headers

    The request headers that are not listed in `x-middleware-override-headers` have been
    deleted by the middleware and must not be forwarded.
  */
  const responseHeaders = result.headers as Headers;
  const reqHeaders: Record<string, string> = {};
  const resHeaders: Record<string, string | string[]> = {};
  let middlewareSetCookie: string | undefined;

  // These are internal headers used by Next.js, we don't want to expose them to the client
  // NOTE: keys must be in lowercase to match the normalized header keys.
  // See `resolve-routes.ts` in Next.js for the headers it drops from the middleware response.
  const filteredHeaders = [
    "x-middleware-override-headers",
    "x-middleware-next",
    "x-middleware-rewrite",
    "x-middleware-redirect",
    "x-middleware-refresh",
    // We need to drop `content-encoding` because it will be decoded
    "content-encoding",
  ];

  const xMiddlewareKey = "x-middleware-request-";
  responseHeaders.forEach((value, key) => {
    // Always use the normalized key (lowercase) for comparison and storage.
    const normalizedKey = key.toLowerCase();
    if (normalizedKey.startsWith(xMiddlewareKey)) {
      const k = normalizedKey.substring(xMiddlewareKey.length);
      reqHeaders[k] = value;
    } else {
      if (filteredHeaders.includes(normalizedKey)) return;
      // `x-middleware-set-cookie` holds a copy of the cookies set by the middleware,
      // including the `HttpOnly` ones. It must never be sent to the client.
      // It is only forwarded on the request (see below) so that `cookies().get()` sees them.
      if (normalizedKey === MIDDLEWARE_SET_COOKIE_HEADER) {
        middlewareSetCookie = value;
        return;
      }
      // Headers.forEach folds same-name headers; use getSetCookie() below instead.
      if (normalizedKey === "set-cookie") return;
      if (REDIRECTS.has(statusCode) && normalizedKey === "location") {
        resHeaders[normalizedKey] = normalizeLocationHeader(
          value,
          internalEvent.url,
        );
      } else {
        resHeaders[normalizedKey] = value;
      }
    }
  });
  // Next folds the cookies set through `cookies()` in the middleware into a single
  // comma-joined `set-cookie` header, so each entry here may be compound.
  // Next itself splits them back in `runMiddleware` (`next-server.ts`).
  const setCookies = responseHeaders
    .getSetCookie()
    .flatMap((maybeCompoundCookie) =>
      parseSetCookieHeader(maybeCompoundCookie),
    );
  if (setCookies.length > 0) {
    resHeaders["set-cookie"] = setCookies;
  }

  const overrideHeaders = responseHeaders.get("x-middleware-override-headers");
  const overriddenHeaders =
    overrideHeaders === null
      ? undefined
      : new Set(
          overrideHeaders.split(",").map((key) => key.trim().toLowerCase()),
        );
  const newHeaders: Record<string, string> = Object.fromEntries(
    [...Object.entries(internalEvent.headers), ...Object.entries(reqHeaders)]
      .map(([key, value]) => [key.toLowerCase(), value] as const)
      .filter(([key]) => !overriddenHeaders || overriddenHeaders.has(key)),
  );
  // Next.js forwards `x-middleware-set-cookie` after applying the override allowlist,
  // so it is never filtered out (see `resolve-routes.ts`).
  if (middlewareSetCookie !== undefined) {
    newHeaders[MIDDLEWARE_SET_COOKIE_HEADER] = middlewareSetCookie;
  }

  // If the middleware returned a Rewrite, set the `url` to the pathname of the rewrite
  // NOTE: the header was added to `req` from above
  const rewriteUrl = responseHeaders.get("x-middleware-rewrite");
  let isExternalRewrite = false;
  let middlewareQuery = internalEvent.query;
  let newUrl = internalEvent.url;
  if (rewriteUrl) {
    newUrl = rewriteUrl;
    // If not a string, it should probably throw
    if (isExternal(newUrl, internalEvent.headers.host as string)) {
      isExternalRewrite = true;
    } else {
      const rewriteUrlObject = new URL(rewriteUrl);
      // Search params from the rewritten URL override the original search params

      middlewareQuery = getQueryFromSearchParams(rewriteUrlObject.searchParams);

      // We still need to add internal search params to the query string for pages router on older versions of Next.js
      if ("__nextDataReq" in internalEvent.query) {
        middlewareQuery.__nextDataReq = internalEvent.query.__nextDataReq;
      }
    }
  }

  // Return the response directly when the middleware uses neither `next()` nor `rewrite()`,
  // or when it sets a redirect status and a `location` header on `next()` or an internal rewrite.
  // External rewrites are proxied first (see `resolve-routes.ts` in Next.js).
  const isRedirect =
    !isExternalRewrite &&
    REDIRECTS.has(statusCode) &&
    Boolean(responseHeaders.get("location"));
  if (
    isRedirect ||
    (!rewriteUrl && !responseHeaders.get("x-middleware-next"))
  ) {
    // transfer response body to res
    const body = (result.body as ReadableStream) ?? emptyReadableStream();

    return {
      type: internalEvent.type,
      statusCode: statusCode,
      headers: resHeaders,
      body,
      isBase64Encoded: false,
    } satisfies InternalResult;
  }

  return {
    responseHeaders: resHeaders,
    url: newUrl,
    rawPath: new URL(newUrl).pathname,
    type: internalEvent.type,
    headers: newHeaders,
    body: internalEvent.body,
    method: internalEvent.method,
    query: middlewareQuery,
    cookies: internalEvent.cookies,
    remoteAddress: internalEvent.remoteAddress,
    isExternalRewrite,
    rewriteStatusCode:
      !isExternalRewrite && statusCode !== 200 ? statusCode : undefined,
  } satisfies MiddlewareEvent;
}
