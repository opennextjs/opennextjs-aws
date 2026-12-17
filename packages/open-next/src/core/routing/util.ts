import crypto from "node:crypto";
import type { OutgoingHttpHeaders } from "node:http";
import { parse as parseQs, stringify as stringifyQs } from "node:querystring";

import {
  BuildId,
  HtmlPages,
  NextConfig,
  PrerenderManifest,
} from "config/index.js";
import type { IncomingMessage } from "http/index.js";
import { OpenNextNodeResponse } from "http/openNextResponse.js";
import { getQueryFromIterator, parseHeaders } from "http/util.js";
import type {
  FunctionsConfigManifest,
  MiddlewareManifest,
} from "types/next-types";
import type {
  InternalEvent,
  InternalResult,
  RoutingResult,
  StreamCreator,
} from "types/open-next.js";

import { ReadableStream } from "node:stream/web";
import { debug, error } from "../../adapters/logger.js";
import { isBinaryContentType } from "../../utils/binary.js";
import {
  CACHE_CONTROL_HEADER,
  ISR_HEADER,
  NEXTJS_CACHE_HEADER,
  NO_STORE_CACHE_CONTROL,
  OPEN_NEXT_REVALIDATED_HEADER,
  PRERENDER_REVALIDATE_HEADER,
  fixCacheControlForError,
  resolveCacheControl,
} from "../../utils/cacheHeaders.js";
import { localizePath } from "./i18n/index.js";
import { generateMessageGroupId } from "./queue.js";

/**
 * Whether the request is an ISR revalidation sent by OpenNext.
 *
 * `x-isr: 1` can be sent by any client, so the request must also send the preview mode id
 * (only known at build time) in `x-prerender-revalidate`.
 *
 * @param headers The headers of the request
 * @returns `true` for an ISR revalidation
 */
export function isISRRevalidationRequest(
  headers: Record<string, string | undefined>,
) {
  const previewModeId = PrerenderManifest?.preview?.previewModeId;
  return (
    headers[ISR_HEADER] === "1" &&
    !!previewModeId &&
    headers[PRERENDER_REVALIDATE_HEADER] === previewModeId
  );
}

/**
 *
 * @__PURE__
 */
export function isExternal(url?: string, host?: string) {
  if (!url) return false;
  const pattern = /^https?:\/\//;
  if (!pattern.test(url)) return false;

  if (host) {
    try {
      const parsedUrl = new URL(url);
      return parsedUrl.host !== host;
    } catch {
      // If URL parsing fails, fall back to substring check
      return !url.includes(host);
    }
  }
  return true;
}

/**
 * Parses a raw query string into decoded scalar or repeated values.
 *
 * The result has the same shape the converters produce from `URLSearchParams`
 * and follows Next.js's decoded query representation.
 * https://github.com/vercel/next.js/blob/3439bde/packages/next/src/shared/lib/router/utils/querystring.ts#L34-L48
 *
 * @param query The query string without a leading question mark
 * @returns The decoded scalar and repeated query values
 *
 * @__PURE__
 */
export function convertFromQueryString(query: string) {
  if (query === "") return {};
  return getQueryFromIterator(new URLSearchParams(query).entries());
}

/**
 * Splits an URL into its parts
 *
 * The URL is a route destination, i.e. a `path-to-regexp` pattern rather than a
 * well formed URL, so it can not be parsed with `new URL()` which would percent
 * encode some of the pattern characters. Like Next.js, the fragment is kept
 * separate from the query while destination parameters are interpolated.
 * https://github.com/vercel/next.js/blob/3439bde/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L221-L299
 *
 * @param url The URL to split
 * @param isExternal Whether the URL points to an external host
 * @returns The protocol, hostname, pathname, query string and fragment
 * @throws When `isExternal` is true and the URL is not an absolute HTTP(S) URL
 *
 * @__PURE__
 */
export function getUrlParts(url: string, isExternal: boolean) {
  const hashIndex = url.indexOf("#");
  const hash = hashIndex === -1 ? "" : url.slice(hashIndex);
  const urlWithoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex);

  if (!isExternal) {
    const regex = /\/([^?]*)\??(.*)/;
    const match = urlWithoutHash.match(regex);
    return {
      hostname: "",
      pathname: urlWithoutHash.startsWith("/") ? `/${match?.[1] ?? ""}` : "",
      protocol: "",
      queryString: match?.[2] ?? "",
      hash,
    };
  }

  const regex = /^(https?:)\/\/?([^\/\s?]+)(\/[^?]*)?(\?.*)?/;
  const match = urlWithoutHash.match(regex);
  if (!match) {
    throw new Error(`Invalid external URL: ${url}`);
  }
  return {
    protocol: match[1] ?? "https:",
    hostname: match[2],
    pathname: match[3] ?? "",
    queryString: match[4]?.slice(1) ?? "",
    hash,
  };
}

/**
 * Creates an URL to a Next page
 *
 * @param baseUrl Used to get the origin
 * @param path The pathname
 * @returns The Next URL considering the basePath
 *
 * @__PURE__
 */
export function constructNextUrl(baseUrl: string, path: string) {
  // basePath is generated as "" if not provided on Next.js 15 (not sure about older versions)
  const nextBasePath = NextConfig.basePath ?? "";
  const url = new URL(`${nextBasePath}${path}`, baseUrl);
  return url.href;
}

/**
 * Returns the path without the basePath.
 *
 * A path outside of the basePath is returned as it is.
 *
 * @param path The path, with the basePath
 * @returns The path without the basePath, `/` for the basePath itself
 */
export function removeBasePath(path: string): string {
  const basePath = NextConfig.basePath;
  if (!basePath) {
    return path;
  }
  if (path === basePath) {
    return "/";
  }
  return path.startsWith(`${basePath}/`) ? path.slice(basePath.length) : path;
}

/**
 *
 * @__PURE__
 */
export function convertRes(res: OpenNextNodeResponse): InternalResult {
  // Format Next.js response to Lambda response
  const statusCode = res.statusCode || 200;
  // When using HEAD requests, it seems that flushHeaders is not called, not sure why
  // Probably some kind of race condition
  const headers = parseHeaders(res.getFixedHeaders());
  const isBase64Encoded =
    isBinaryContentType(headers["content-type"]) ||
    !!headers["content-encoding"];
  const body = new ReadableStream({
    pull(controller) {
      if (!res._chunks || res._chunks.length === 0) {
        controller.close();
        return;
      }

      controller.enqueue(res._chunks.shift());
    },
  });
  return {
    type: "core",
    statusCode,
    headers,
    body,
    isBase64Encoded,
  };
}

/**
 * Make sure that multi-value query parameters are transformed to
 * ?key=value1&key=value2&... so that Next converts those parameters
 * to an array when reading the query parameters
 * Keys and values are expected decoded (as produced by the converters) and are
 * percent-encoded here, so a value such as "h&m" survives as "h%26m"
 * @__PURE__
 */
export function convertToQueryString(query: Record<string, string | string[]>) {
  const searchParams = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach((entry) => searchParams.append(key, entry));
    } else {
      searchParams.append(key, value);
    }
  });

  const queryString = searchParams.toString();
  return queryString ? `?${queryString}` : "";
}

/**
 * Given a raw query string, returns a record with key value-array pairs
 * similar to how multiValueQueryStringParameters are structured
 * @__PURE__
 */
export function convertToQuery(querystring: string) {
  if (!querystring) return {};
  const query = new URLSearchParams(querystring);
  const queryObject: Record<string, string[] | string> = {};

  for (const key of query.keys()) {
    const queries = query.getAll(key);
    queryObject[key] = queries.length > 1 ? queries : queries[0];
  }

  return queryObject;
}

/**
 *
 * @__PURE__
 */
export function getMiddlewareMatch(
  middlewareManifest: MiddlewareManifest,
  functionsManifest?: FunctionsConfigManifest,
) {
  if (functionsManifest?.functions?.["/_middleware"]) {
    return (
      functionsManifest.functions["/_middleware"].matchers?.map(
        ({ regexp }) => new RegExp(regexp),
      ) ?? [/.*/]
    );
  }
  const rootMiddleware = middlewareManifest.middleware["/"];
  if (!rootMiddleware?.matchers) return [];
  return rootMiddleware.matchers.map(({ regexp }) => new RegExp(regexp));
}

/**
 *
 * @__PURE__
 */
export function escapeRegex(
  str: string,
  { isPath }: { isPath?: boolean } = {},
) {
  const result = str
    .replaceAll("(.)", "_µ1_")
    .replaceAll("(..)", "_µ2_")
    .replaceAll("(...)", "_µ3_");
  return isPath ? result : result.replaceAll("+", "_µ4_");
}

/**
 *
 * @__PURE__
 */
export function unescapeRegex(str: string) {
  return str
    .replaceAll("_µ1_", "(.)")
    .replaceAll("_µ2_", "(..)")
    .replaceAll("_µ3_", "(...)")
    .replaceAll("_µ4_", "+");
}

/**
 * @__PURE__
 */
export function convertBodyToReadableStream(
  method: string,
  body?: string | Buffer,
) {
  if (method === "GET" || method === "HEAD") return undefined;
  if (!body) return undefined;
  return new ReadableStream({
    start(controller) {
      controller.enqueue(body);
      controller.close();
    },
  });
}

/**
 * Returns the path of a request as listed in `HtmlPages`.
 *
 * `HtmlPages` are the pages manifest keys of the HTML pages: localized when i18n is configured,
 * without the basePath and without a trailing slash (except for `/`).
 *
 * @param internalEvent The request
 * @returns The localized path without basePath nor trailing slash,
 *   `undefined` when the path is outside of the basePath
 */
function getHtmlPagePath(internalEvent: InternalEvent): string | undefined {
  const localizedPath = localizePath(internalEvent);
  const path = removeBasePath(localizedPath);
  if (NextConfig.basePath && path === localizedPath) {
    return undefined;
  }
  // The canonical path has a trailing slash with `trailingSlash`,
  // and both forms are served with `skipTrailingSlashRedirect`
  return path !== "/" && path.endsWith("/") ? path.slice(0, -1) : path;
}

/**
 * Sets the static HTML cache policy without weakening a response's cache restrictions.
 *
 * HTML pages are cached by the CDN while error pages (`/404` and `/500`) must not be cached.
 * The root is not cached with i18n locale detection, its response depends on the visitor preferred locale.
 *
 * @param internalEvent The routed request
 * @param headers The outgoing headers to update in place
 * @returns Nothing
 * @__PURE__
 */
export function fixCacheHeaderForHtmlPages(
  internalEvent: InternalEvent,
  headers: OutgoingHttpHeaders,
) {
  // We don't want to cache error pages, requests rewritten to them have no basePath
  if (internalEvent.rawPath === "/404" || internalEvent.rawPath === "/500") {
    fixCacheControlForError(
      headers,
      internalEvent.rawPath === "/404" ? 404 : 500,
    );
    return;
  }
  const path = getHtmlPagePath(internalEvent);
  if (path === undefined) {
    return;
  }
  // Error pages requested directly, e.g. `<basePath>/404` or `/en/404`
  const i18n = NextConfig.i18n;
  // With i18n, the path always starts with a locale
  const unlocalizedPath = i18n ? path.replace(/^\/[^/]+/, "") || "/" : path;
  if (unlocalizedPath === "/404" || unlocalizedPath === "/500") {
    fixCacheControlForError(headers, unlocalizedPath === "/404" ? 404 : 500);
    return;
  }
  // The root is either redirected to the preferred locale or served with the default locale,
  // depending on the domain, the `NEXT_LOCALE` cookie and the `Accept-Language` header
  if (
    i18n &&
    i18n.localeDetection !== false &&
    removeBasePath(internalEvent.rawPath) === "/"
  ) {
    return;
  }
  // WORKAROUND: `NextServer` does not set cache headers for HTML pages
  // https://opennext.js.org/aws/v2/advanced/workaround#workaround-nextserver-does-not-set-cache-headers-for-html-pages
  // Requests containing an `x-middleware-prefetch` header must not be cached
  if (
    HtmlPages.includes(path) &&
    !internalEvent.headers["x-middleware-prefetch"]
  ) {
    headers[CACHE_CONTROL_HEADER] = resolveCacheControl(
      headers[CACHE_CONTROL_HEADER],
      "public, max-age=0, s-maxage=31536000, must-revalidate",
    );
  }
}

/**
 *
 * @__PURE__
 */
export function fixSWRCacheHeader(headers: OutgoingHttpHeaders) {
  // WORKAROUND: `NextServer` does not set correct SWR cache headers — https://github.com/sst/open-next#workaround-nextserver-does-not-set-correct-swr-cache-headers
  let cacheControl = headers[CACHE_CONTROL_HEADER];
  if (!cacheControl) return;
  if (Array.isArray(cacheControl)) {
    cacheControl = cacheControl.join(",");
  }
  if (typeof cacheControl !== "string") return;
  headers[CACHE_CONTROL_HEADER] = cacheControl.replace(
    /\bstale-while-revalidate(?!=)/,
    "stale-while-revalidate=2592000", // 30 days
  );
}

/**
 *
 * @__PURE__
 */
export function addOpenNextHeader(headers: OutgoingHttpHeaders) {
  if (NextConfig.poweredByHeader) {
    headers["X-OpenNext"] = "1";
  }
  if (globalThis.openNextDebug) {
    headers["X-OpenNext-Version"] = globalThis.openNextVersion;
  }
  if (process.env.OPEN_NEXT_REQUEST_ID_HEADER || globalThis.openNextDebug) {
    headers["X-OpenNext-RequestId"] =
      globalThis.__openNextAls.getStore()?.requestId;
  }
}

/**
 * Sets `x-opennext-revalidated: 1` on the response to an ISR revalidation request.
 *
 * The header tells the revalidation function that the server accepted the preview mode id (both
 * come from the same build), so Next.js handled the request as an on-demand revalidation.
 * It does not tell that the regenerated page was stored: cache write errors are only logged.
 *
 * @param headers The response headers, mutated in place
 */
export function addRevalidatedHeader(headers: OutgoingHttpHeaders) {
  if (globalThis.__openNextAls?.getStore()?.isISRRevalidation) {
    headers[OPEN_NEXT_REVALIDATED_HEADER] = "1";
  }
}

/**
 * Queues the background revalidation of a page served from a stale cache entry.
 *
 * `patchBackgroundRevalidation` records in the request store whether Next.js served a stale
 * entry. It is needed for a resumed PPR page: Next.js does not set `x-nextjs-cache` on a response
 * with a postponed part. `x-nextjs-cache: STALE` is still checked in case the patch did not apply.
 *
 * Nothing is queued while handling a revalidation request, so revalidations can not loop.
 * Errors from the queue are logged and not thrown.
 *
 * @param host The host of the request
 * @param rawPath The path of the request
 * @param headers The headers of the response
 * @param req The request, used to revalidate the rewritten URL
 * @__PURE__
 */
export async function revalidateIfRequired(
  host: string,
  rawPath: string,
  headers: OutgoingHttpHeaders,
  req?: IncomingMessage,
) {
  const store = globalThis.__openNextAls.getStore();
  // A revalidation must not queue another one
  if (store?.isISRRevalidation) {
    return;
  }
  if (store?.isStale === true || headers[NEXTJS_CACHE_HEADER] === "STALE") {
    // If the URL is rewritten, revalidation needs to be done on the rewritten URL.
    // - Link to Next.js doc: https://nextjs.org/docs/pages/building-your-application/data-fetching/incremental-static-regeneration#on-demand-revalidation
    // - Link to NextInternalRequestMeta: https://github.com/vercel/next.js/blob/57ab2818b93627e91c937a130fb56a36c41629c3/packages/next/src/server/request-meta.ts#L11
    // @ts-ignore
    const internalMeta = req?.[Symbol.for("NextInternalRequestMeta")];

    // When using Pages Router, two requests will be received:
    // 1. one for the page: /foo
    // 2. one for the json data: /_next/data/BUILD_ID/foo.json
    // The rewritten url is correct for 1, but that for the second request
    // does not include the "/_next/data/" prefix. Need to add it.
    const revalidateUrl = internalMeta?._nextDidRewrite
      ? rawPath.startsWith("/_next/data/")
        ? `/_next/data/${BuildId}${internalMeta?._nextRewroteUrl}.json`
        : internalMeta?._nextRewroteUrl
      : rawPath;

    // Include the entry's `lastModified` and `etag` in `MessageDeduplicationId` so that
    // concurrent requests to the same stale entry deduplicate, while a regenerated entry gets a
    // new id and is not dropped by SQS FIFO's 5-minute deduplication window.
    // https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/using-messagededuplicationid-property.html
    try {
      const hash = (str: string) =>
        crypto.createHash("md5").update(str).digest("hex");

      const lastModified = store?.lastModified ?? 0;

      // For some weird cases, lastModified is not set, haven't been able to figure out yet why.
      // For those cases we also include the etag in the deduplication id.
      const eTag = `${headers.etag ?? headers.ETag ?? ""}`;

      await globalThis.queue.send({
        MessageBody: {
          host,
          url: revalidateUrl,
          eTag,
          // The time of the entry, so that the queue can skip it when it was revalidated since
          lastModified,
        },
        MessageDeduplicationId: hash(`${rawPath}-${lastModified}-${eTag}`),
        MessageGroupId: generateMessageGroupId(rawPath),
      });
    } catch (e) {
      error(`Failed to revalidate stale page ${rawPath}`, e);
    }
  }
}

/**
 * Adjusts the shared-cache lifetime for ISR without discarding storage or validation restrictions.
 *
 * @param headers The outgoing headers to update in place
 * @returns Nothing
 * @__PURE__
 */
export function fixISRHeaders(headers: OutgoingHttpHeaders) {
  const sMaxAgeRegex = /s-maxage=(\d+)/;
  const match = headers[CACHE_CONTROL_HEADER]?.match(sMaxAgeRegex);
  const sMaxAge = match ? Number.parseInt(match[1]) : undefined;
  // We only apply the fix if the cache-control header contains s-maxage
  if (!sMaxAge) {
    return;
  }
  if (headers[NEXTJS_CACHE_HEADER] === "REVALIDATED") {
    headers[CACHE_CONTROL_HEADER] = NO_STORE_CACHE_CONTROL;
    return;
  }
  const _lastModified = globalThis.__openNextAls.getStore()?.lastModified ?? 0;
  if (headers[NEXTJS_CACHE_HEADER] === "HIT" && _lastModified > 0) {
    debug(
      "cache-control",
      headers[CACHE_CONTROL_HEADER],
      _lastModified,
      Date.now(),
    );

    // 31536000 is the default s-maxage value for SSG pages
    if (sMaxAge && sMaxAge !== 31536000) {
      // calculate age
      const age = Math.round((Date.now() - _lastModified) / 1000);
      const remainingTtl = Math.max(sMaxAge - age, 1);
      headers[CACHE_CONTROL_HEADER] = resolveCacheControl(
        headers[CACHE_CONTROL_HEADER],
        `s-maxage=${remainingTtl}, stale-while-revalidate=2592000`,
      );
    }
  }
  if (headers[NEXTJS_CACHE_HEADER] !== "STALE") return;

  // If the cache is stale, we revalidate in the background
  // In order for CloudFront SWR to work, we set the stale-while-revalidate value to 2 seconds
  // This will cause CloudFront to cache the stale data for a short period of time while we revalidate in the background
  // Once the revalidation is complete, CloudFront will serve the fresh data
  headers[CACHE_CONTROL_HEADER] = resolveCacheControl(
    headers[CACHE_CONTROL_HEADER],
    "s-maxage=2, stale-while-revalidate=2592000",
  );
}

/**
 * Creates the response passed to Next.js, or used to stream a result of the routing.
 *
 * @param routingResult The routing result, its event is used to fix the headers
 * @param headers The initial response headers
 * @param responseStream The stream creator, when streaming
 * @param isRoutingResponse Whether the response is a result of the routing (e.g. a redirect, a middleware response
 *   or a cached ISR page) rather than a response from Next.js. The HTML pages cache policy only applies to Next.js
 *   responses, HTML pages are always served by Next.js.
 * @returns The response
 * @__PURE__
 */
export function createServerResponse(
  routingResult: RoutingResult,
  headers: Record<string, string | string[] | undefined>,
  responseStream?: StreamCreator,
  isRoutingResponse = false,
) {
  const internalEvent = routingResult.internalEvent;
  return new OpenNextNodeResponse(
    (_headers) => {
      if (!isRoutingResponse) {
        fixCacheHeaderForHtmlPages(internalEvent, _headers);
      }
      fixSWRCacheHeader(_headers);
      addOpenNextHeader(_headers);
      addRevalidatedHeader(_headers);
      fixISRHeaders(_headers);
    },
    async (_headers) => {
      await revalidateIfRequired(
        internalEvent.headers.host,
        internalEvent.rawPath,
        _headers,
      );
      await invalidateCDNOnRequest(routingResult, _headers);
    },
    responseStream,
    headers,
    routingResult.rewriteStatusCode,
  );
}

// This function is used only for `res.revalidate()`
export async function invalidateCDNOnRequest(
  params: RoutingResult,
  headers: OutgoingHttpHeaders,
) {
  const { internalEvent, resolvedRoutes, initialURL } = params;
  const initialPath = new URL(initialURL).pathname;
  if (
    !isISRRevalidationRequest(internalEvent.headers) &&
    headers[NEXTJS_CACHE_HEADER] === "REVALIDATED"
  ) {
    await globalThis.cdnInvalidationHandler.invalidatePaths([
      {
        initialPath,
        rawPath: internalEvent.rawPath,
        resolvedRoutes,
      },
    ]);
  }
}

/**
 * Normalizes the Location header to either be a relative path or a full URL.
 * If the Location header is relative to the origin, it will return a relative path.
 * If it is an absolute URL, it will return the full URL.
 * Redirects from Next config query parameters are encoded using `stringifyQs`
 * Redirects from the middleware the query parameters are not encoded.
 *
 * @param location The Location header value
 * @param baseUrl The base URL to use for relative paths (i.e the original request URL)
 * @param encodeQuery Optional flag to indicate if query parameters should be encoded in the Location header
 * @returns An absolute or relative Location header value
 */
export function normalizeLocationHeader(
  location: string,
  baseUrl: string,
  encodeQuery = false,
): string {
  if (!URL.canParse(location)) {
    // If the location is not a valid URL, return it as-is
    return location;
  }

  const locationURL = new URL(location);
  const origin = new URL(baseUrl).origin;

  let search = locationURL.search;
  // If encodeQuery is true, we need to encode the query parameters
  // We could have used URLSearchParams, but that doesn't match what Next does.
  if (encodeQuery && search) {
    search = `?${stringifyQs(parseQs(search.slice(1)))}`;
  }
  const href = `${locationURL.origin}${locationURL.pathname}${search}${locationURL.hash}`;
  // The URL is relative if the origin is the same as the base URL's origin
  if (locationURL.origin === origin) {
    return href.slice(origin.length);
  }
  return href;
}
