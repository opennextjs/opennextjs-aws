import { createHash } from "node:crypto";

import {
  AppPathsManifest,
  NextConfig,
  PagesManifest,
  PrerenderManifest,
} from "config/index";
import type { Meta } from "types/cache";
import type {
  InternalEvent,
  InternalResult,
  MiddlewareEvent,
  ResolvedRoute,
} from "types/open-next";
import type { CacheValue } from "types/overrides";
import { decodePathParams, isFilePath } from "utils/normalize-path";
import { emptyReadableStream, toReadableStream } from "utils/stream";

import { isBinaryContentType } from "utils/binary";
import {
  getTagsFromValue,
  hasBeenRevalidated,
  isStale,
  reportTagCacheResult,
} from "utils/cache";
import {
  CACHE_CONTROL_HEADER,
  CACHE_TAGS_HEADER,
  NEXT_POSTPONED_HEADER,
  NO_STORE_CACHE_CONTROL,
  OPEN_NEXT_CACHE_HEADER,
  PRERENDER_REVALIDATE_HEADER,
  fixCacheControlForError,
  hasPreviewModeCookie,
  resolveCacheControl,
} from "utils/cacheHeaders";
import {
  type RouteCacheManifests,
  getDynamicRouteCachePathname,
  getPrerenderRouteCacheKey,
  getRouteCacheKey,
  getRouteCacheOwner,
  useRouteCacheKeys,
} from "utils/routeCacheKey";
import { debug } from "../../adapters/logger";
import { localizePathname } from "./i18n";
import { generateMessageGroupId } from "./queue";
import { dynamicRouteMatcher } from "./routeMatcher";
import { removeBasePath } from "./util";

const CACHE_ONE_YEAR = 60 * 60 * 24 * 365;
const CACHE_ONE_MONTH = 60 * 60 * 24 * 30;

/**
 * Determines the effective revalidate duration for a given path/value combination.
 *
 * The prerender manifest is consulted when `revalidate` is not explicitly set.
 *
 * @param path The localized path of the request
 * @param revalidate The revalidate value stored in the cache entry
 * @returns The revalidate duration in seconds, `CACHE_ONE_YEAR` for SSG
 */
function computeFinalRevalidate(
  path: string,
  revalidate?: number | false,
): number {
  const routes = PrerenderManifest?.routes ?? {};
  const effectiveRevalidate =
    revalidate === undefined && Object.hasOwn(routes, path)
      ? routes[path].initialRevalidateSeconds
      : revalidate;
  return effectiveRevalidate === undefined || effectiveRevalidate === false
    ? CACHE_ONE_YEAR
    : effectiveRevalidate;
}

/**
 * The time-based freshness of a cache entry, see `getCacheTiming`.
 */
type CacheTiming = {
  /** The interval used for this verdict, captured before invoking the entry callback. */
  revalidate: number | false | undefined;
  /** Whether the entry never expires from time (no `revalidate`) */
  isSSG: boolean;
  /** Time before the entry needs to be revalidated, in seconds. It is at least 1 */
  remainingTtl: number;
  /** Whether the `revalidate` time of the entry has elapsed, always `false` for SSG */
  isStaleFromTime: boolean;
};

/**
 * Computes the time-based freshness of a cache entry.
 *
 * It depends on the current time: it should be called once per read so that everything
 * derived from it is consistent.
 *
 * @param path The localized path of the request
 * @param revalidate The revalidate value stored in the cache entry
 * @param lastModified The last modified time of the cache entry, in ms
 * @returns The time-based freshness of the entry
 */
function getCacheTiming(
  path: string,
  revalidate: number | false | undefined,
  lastModified: number | undefined,
): CacheTiming {
  const finalRevalidate = computeFinalRevalidate(path, revalidate);
  // SSG uses one year cache
  const isSSG = finalRevalidate === CACHE_ONE_YEAR;
  const age = Math.round((Date.now() - (lastModified ?? 0)) / 1000);
  // The TTL is at least 1s. An entry with 1s or less to live is considered stale.
  const remainingTtl = Math.max(finalRevalidate - age, 1);
  return {
    revalidate,
    isSSG,
    remainingTtl,
    isStaleFromTime: !isSSG && remainingTtl === 1,
  };
}

/*
 * We use this header to prevent Firefox (and possibly some CDNs) from incorrectly reusing the RSC responses during caching.
 * This can especially happen when there's a redirect in the middleware as the `_rsc` query parameter is not visible there.
 * So it will get dropped during the redirect, which results in the RSC response being cached instead of the actual HTML on the path `/`.
 * This value can be found in the routes manifest, under `rsc.varyHeader`.
 * They recompute it here in Next:
 * https://github.com/vercel/next.js/blob/c5bf5bb4c8b01b1befbbfa7ad97a97476ee9d0d7/packages/next/src/server/base-server.ts#L2011
 * Also see this PR: https://github.com/vercel/next.js/pull/79426
 */
const VARY_HEADER =
  "RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch, Next-Url";
const NEXT_SEGMENT_PREFETCH_HEADER = "next-router-segment-prefetch";
const NEXT_PRERENDER_HEADER = "x-nextjs-prerender";

/**
 * Internal header that can be stored in a cache entry but must not be sent to the client.
 *
 * It is set when a route handler calls `response.cookies` and contains the `HttpOnly` cookies.
 * Next.js strips it in `sendResponse` when it serves a cached response.
 */
const MIDDLEWARE_SET_COOKIE_HEADER = "x-middleware-set-cookie";

/**
 * Returns the headers stored in a cache entry, without the internal headers.
 *
 * The internal headers are `x-middleware-set-cookie` and `x-next-cache-tags`.
 * The keys are lowercased so that the routing headers, also lowercase, replace them instead of being added
 * next to them (see `applyResponseHeaders`).
 * The cache entry is not mutated as it could be shared (i.e. by an in-memory cache).
 *
 * @param headers The headers stored in the cache entry meta
 * @returns A copy of the headers without the internal headers, keyed by lowercase name
 */
function getCachedResponseHeaders(
  headers: Meta["headers"],
): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    const lowerKey = key.toLowerCase();
    if (
      value === undefined ||
      lowerKey === MIDDLEWARE_SET_COOKIE_HEADER ||
      lowerKey === CACHE_TAGS_HEADER
    ) {
      continue;
    }
    result[lowerKey] = value;
  }
  return result;
}

/**
 * Computes the cache headers of a response served from a cache entry.
 *
 * A revalidation is queued when the entry is stale, either from time or from a tag. It is sent to the canonical
 * path of the page, which has a trailing `/` with `trailingSlash` unless its last segment looks like a file
 * (`isFilePath`): another path would be redirected and the page would never be revalidated.
 *
 * @param timing The time-based freshness of the entry
 * @param body The response body, used to compute the ETag
 * @param host The host of the request, used for the revalidation
 * @param lastModified The last modified time of the cache entry, in ms
 * @param isStaleFromTag Whether the tag cache reported the entry as stale
 * @param revalidationPath The path to revalidate, in its original encoding
 * @param revalidationKey The cache key, used to deduplicate the revalidations
 * @returns The `cache-control`, `x-opennext-cache` and `etag` headers
 */
async function computeCacheControl(
  timing: CacheTiming,
  body: string,
  host: string,
  lastModified: number | undefined,
  isStaleFromTag: boolean,
  revalidationPath: string,
  revalidationKey: string,
) {
  const { revalidate, isSSG, remainingTtl, isStaleFromTime } = timing;
  const hash = (str: string) => createHash("md5").update(str).digest("hex");
  // RFC 9110 entity-tag is a quoted opaque-tag. CloudFront drops unquoted ETags
  // when serving compressed objects.
  const etag = `"${hash(body)}"`;
  if (revalidate === 0) {
    // This one should never happen
    return {
      [CACHE_CONTROL_HEADER]: NO_STORE_CACHE_CONTROL,
      [OPEN_NEXT_CACHE_HEADER]: "ERROR",
      etag,
    };
  }

  const isStale = isStaleFromTime || isStaleFromTag;

  if (!isSSG || isStaleFromTag) {
    const sMaxAge = isStaleFromTag ? 1 : remainingTtl;
    debug("sMaxAge", {
      remainingTtl,
      lastModified,
      revalidate,
      isStaleFromTag,
    });
    if (isStale) {
      let url =
        NextConfig.trailingSlash &&
        revalidationPath !== "/" &&
        !isFilePath(revalidationPath)
          ? `${revalidationPath}/`
          : revalidationPath;
      if (NextConfig.basePath) {
        url = `${NextConfig.basePath}${url}`;
      }
      await globalThis.queue.send({
        MessageBody: {
          host,
          url,
          eTag: etag,
          lastModified: lastModified ?? Date.now(),
        },
        // The body differs per request type and per segment, so it must not be part of the id.
        MessageDeduplicationId: hash(`${revalidationKey}-${lastModified}`),
        MessageGroupId: generateMessageGroupId(revalidationKey),
      });
    }
    return {
      [CACHE_CONTROL_HEADER]: `s-maxage=${sMaxAge}, stale-while-revalidate=${CACHE_ONE_MONTH}`,
      [OPEN_NEXT_CACHE_HEADER]: isStale ? "STALE" : "HIT",
      etag,
    };
  }
  return {
    [CACHE_CONTROL_HEADER]: `s-maxage=${CACHE_ONE_YEAR}, stale-while-revalidate=${CACHE_ONE_MONTH}`,
    [OPEN_NEXT_CACHE_HEADER]: "HIT",
    etag,
  };
}

/**
 * Computes the body of an RSC response from a cached app router entry.
 *
 * @param event The incoming event, used to read the segment prefetch header
 * @param cachedValue The cache entry, must be of type `app`
 * @returns The body and the headers to add to the response, or `undefined` when
 * the entry can not serve the request - the caller should then fallback to the server.
 * @throws When `cachedValue` is not of type `app`
 */
function getBodyForAppRouter(
  event: MiddlewareEvent,
  cachedValue: CacheValue<"cache">,
): { body: string; additionalHeaders: Record<string, string> } | undefined {
  if (cachedValue.type !== "app") {
    throw new Error("getBodyForAppRouter called with non-app cache value");
  }
  const segmentHeader = event.headers[NEXT_SEGMENT_PREFETCH_HEADER];
  // A request from the client Segment Cache has to be answered with the segment it asked
  // for. The full page payload is not a different-but-valid answer: the router never
  // records the prefetch as satisfied and re-requests it forever.
  // This mirrors how Next serves a cached app page - see the `segmentPrefetchHeader`
  // branch of `packages/next/src/build/templates/app-page.ts`, which responds with the
  // matching segment or an empty 404, and never with the full page.
  //
  // `experimental.prefetchInlining` is deliberately not consulted. Next normalizes every
  // truthy value - including the 16.2+ default - into `{ maxSize, maxBundleSize }`, so it
  // must never be read as a flag. More importantly it has no say here: inlining only
  // changes *which* segments the build emits (an emitted segment then being a bundle that
  // already holds its inlined ancestors), and `segmentData` holds exactly the segments
  // that were emitted, which is exactly the set the router asks for.
  if (typeof segmentHeader === "string" && cachedValue.segmentData) {
    if (Object.hasOwn(cachedValue.segmentData, segmentHeader)) {
      return {
        body: cachedValue.segmentData[segmentHeader],
        additionalHeaders: {
          [NEXT_PRERENDER_HEADER]: "1",
          [NEXT_POSTPONED_HEADER]: "2",
        },
      };
    }
    // The entry holds segments, but not this one. Next answers with an empty 404 here -
    // let the server do that rather than serving a payload of a different shape.
    return undefined;
  }
  // `rsc` is absent when the build collected neither a `.rsc` nor a `.prefetch.rsc` file for
  // this entry - fallback shells, and postponed PPR routes on Next 16.2+, see `CachedFile`.
  // There is nothing valid to serve, and falling back to an empty payload would break the
  // router and let the CDN cache the empty response, so let the server generate it.
  if (cachedValue.rsc === undefined) {
    return undefined;
  }
  return { body: cachedValue.rsc, additionalHeaders: {} };
}

/**
 * Generates the response to serve for a cached `app` or `page` entry.
 *
 * @param event The incoming event
 * @param timing The time-based freshness of the entry
 * @param cachedValue The cache entry, must be of type `app` or `page`
 * @param lastModified The last modified time of the cache entry, in ms
 * @param isStaleFromTag Whether the tag cache reported the entry as stale
 * @param revalidationPath The path to revalidate, in its original encoding
 * @param revalidationKey The cache key, used to deduplicate the revalidations
 * @returns The result to serve, or `undefined` when the entry can not serve the
 * request - the caller should then fallback to the server.
 * @throws When `cachedValue` is neither of type `app` nor `page`
 */
async function generateResult(
  event: MiddlewareEvent,
  timing: CacheTiming,
  cachedValue: CacheValue<"cache">,
  lastModified: number | undefined,
  isStaleFromTag: boolean,
  revalidationPath: string,
  revalidationKey: string,
): Promise<InternalResult | undefined> {
  debug("Returning result from experimental cache");
  let body: string | undefined;
  let type = "application/octet-stream";
  let isDataRequest = false;
  let additionalHeaders: Record<string, string> = {};
  if (cachedValue.type === "app") {
    isDataRequest = event.headers.rsc === "1";
    if (isDataRequest) {
      const appRouterResult = getBodyForAppRouter(event, cachedValue);
      body = appRouterResult?.body;
      additionalHeaders = appRouterResult?.additionalHeaders ?? {};
    } else {
      body = cachedValue.html;
    }
    type = isDataRequest ? "text/x-component" : "text/html; charset=utf-8";
  } else if (cachedValue.type === "page") {
    isDataRequest = Boolean(event.query.__nextDataReq);
    body = isDataRequest ? JSON.stringify(cachedValue.json) : cachedValue.html;
    type = isDataRequest ? "application/json" : "text/html; charset=utf-8";
  } else {
    throw new Error(
      "generateResult called with unsupported cache value type, only 'app' and 'page' are supported",
    );
  }
  // Next.js does not write every file for every route at build time, so the entry might
  // not hold the data needed to serve this particular request.
  if (body === undefined) {
    debug("Missing body in the cache entry, falling back to the server");
    return undefined;
  }
  const cacheControl = await computeCacheControl(
    timing,
    body,
    event.headers.host,
    lastModified,
    isStaleFromTag,
    revalidationPath,
    revalidationKey,
  );
  const statusCode = computeStatusCode(
    event.rewriteStatusCode,
    cachedValue.meta?.status,
  );
  const headers: Record<string, string | string[]> = {
    ...cacheControl,
    "content-type": type,
    ...getCachedResponseHeaders(cachedValue.meta?.headers),
    vary: VARY_HEADER,
    ...additionalHeaders,
  };
  // Applied last so that it wins over both the computed cache control and the one
  // that could be stored in the entry's own headers. This is the same override the
  // server path applies in `OpenNextNodeResponse.fixHeadersForError`, which the
  // interceptor bypasses by returning a result directly.
  fixCacheControlForError(headers, statusCode);
  return {
    type: "core",
    statusCode,
    body: toReadableStream(body, false),
    isBase64Encoded: false,
    headers,
  };
}

/**
 * Computes the status code to return for a cache hit.
 *
 * Sometimes other status codes can be cached, like 404. For these cases, we should return the correct status code.
 * The rewrite status code is set by the middleware in handleMiddleware with
 * `NextResponse.rewrite(url, { status: xxx })` or `NextResponse.next({ status: xxx })`.
 *
 * A meaningful cached status code (i.e. anything but the implicit 200) wins over the rewrite
 * status code, otherwise a middleware status would turn a cached error page into a successful response.
 *
 * @param rewriteStatusCode The status code set by the middleware on a rewrite or `next()`, if any.
 * @param cachedStatusCode The status code stored in the cache entry meta, if any.
 * @returns The status code to return.
 */
function computeStatusCode(
  rewriteStatusCode: number | undefined,
  cachedStatusCode: number | undefined,
): number {
  if (cachedStatusCode !== undefined && cachedStatusCode !== 200) {
    return cachedStatusCode;
  }
  return rewriteStatusCode ?? cachedStatusCode ?? 200;
}

let routeCacheManifests: RouteCacheManifests | undefined;

function getRouteCacheManifests(): RouteCacheManifests {
  routeCacheManifests ??= {
    prerenderManifest: {
      routes: PrerenderManifest?.routes ?? {},
      dynamicRoutes: PrerenderManifest?.dynamicRoutes ?? {},
    },
    appPaths: Object.keys(AppPathsManifest ?? {}),
    pagesManifest: PagesManifest ?? {},
    locales: NextConfig.i18n?.locales,
  };
  return routeCacheManifests;
}

/**
 * Computes the key of the cache entry serving the request.
 *
 * Next.js 15.5.27 and 16.3.8 scope the key by the route owning the entry. It is computed from:
 * - the prerender manifest for prerendered routes,
 * - the dynamic route Next.js would render for entries cached at runtime.
 *
 * @param event The incoming event
 * @param localizedPath The localized and decoded path, without basePath nor trailing slash
 * @param resolvedRoutes Ordered route matches for the final internal pathname
 * @returns The cache key, or `undefined` when the path is not served by an ISR route
 */
function getCacheKey(
  event: MiddlewareEvent,
  localizedPath: string,
  resolvedRoutes: ResolvedRoute[] | undefined,
): string | undefined {
  if (!useRouteCacheKeys(globalThis.nextVersion)) {
    const isISR =
      Object.keys(PrerenderManifest?.routes ?? {}).includes(localizedPath) ||
      Object.values(PrerenderManifest?.dynamicRoutes ?? {}).some((dr) =>
        new RegExp(dr.routeRegex).test(localizedPath),
      );
    // The route is keyed as `/` in the prerender manifest, but the generated
    // cache asset for the index route is uploaded as `/index`.
    if (!isISR) return undefined;
    return localizedPath === "/" ? "/index" : localizedPath;
  }

  const manifests = getRouteCacheManifests();
  if (Object.hasOwn(manifests.prerenderManifest.routes, localizedPath)) {
    const manifestKey = getPrerenderRouteCacheKey(localizedPath, manifests);
    const selectedRoute = resolvedRoutes?.[0];
    // The routing handler always supplies matches. An empty list there means
    // ownership could not be proven and scoped interception must fail closed.
    if (resolvedRoutes && !selectedRoute) return undefined;
    if (!selectedRoute) return manifestKey;
    const selectedOwner = getRouteCacheOwner(selectedRoute.route, manifests);
    if (!selectedOwner) return undefined;
    const selectedKey = getRouteCacheKey(localizedPath, selectedOwner);
    return selectedKey === manifestKey ? manifestKey : undefined;
  }

  // Not prerendered, the entry might have been cached at runtime by a dynamic route.
  // Dynamic routes are sorted by specificity, the first match is the one Next.js renders.
  const dynamicRoute = resolvedRoutes
    ? resolvedRoutes[0]
    : dynamicRouteMatcher(event.rawPath)[0];
  const dynamicPrerender = dynamicRoute
    ? manifests.prerenderManifest.dynamicRoutes[dynamicRoute.route]
    : undefined;
  if (
    !dynamicRoute ||
    !dynamicPrerender ||
    dynamicPrerender.fallback !== null
  ) {
    return undefined;
  }
  const owner = getRouteCacheOwner(dynamicRoute.route, manifests);
  return owner
    ? getRouteCacheKey(
        getDynamicRouteCachePathname(localizedPath, manifests.locales),
        owner,
      )
    : undefined;
}

export async function cacheInterceptor(
  event: MiddlewareEvent,
  resolvedRoutes?: ResolvedRoute[],
): Promise<InternalEvent | InternalResult> {
  if (
    Boolean(event.headers["next-action"]) ||
    Boolean(event.headers[PRERENDER_REVALIDATE_HEADER])
  )
    return event;

  // Only GET and HEAD can be answered from the cache. A form posted without
  // JavaScript carries its server action id in the body, not in the next-action header.
  if (event.method !== "GET" && event.method !== "HEAD") return event;

  // Check for Next.js preview mode cookies
  if (hasPreviewModeCookie(event.headers.cookie)) {
    debug("Preview mode detected, passing through to handler");
    return event;
  }
  const pathWithoutBasePath = removeBasePath(event.rawPath);
  // Locale detection must inspect the first segment after basePath.
  let localizedPath = localizePathname(event, pathWithoutBasePath);
  // We also need to remove trailing slash
  localizedPath = localizedPath.replace(/\/$/, "");

  // Revalidation must request the original encoded spelling so route selection
  // cannot switch from an encoded catch-all to a more specific canonical route.
  const revalidationPath = localizedPath || "/";

  // Then we decode the path params
  try {
    localizedPath = decodePathParams(localizedPath) || "/";
  } catch {
    // Next.js rejects malformed path params. Do not let cache interception
    // partially decode the path and select a different route identity.
    return event;
  }

  debug("Checking cache for", localizedPath, PrerenderManifest);

  const cacheKey = getCacheKey(event, localizedPath, resolvedRoutes);
  debug("cacheKey", cacheKey);
  if (cacheKey) {
    try {
      const cachedData = await globalThis.incrementalCache.get(cacheKey);
      debug("cached data in interceptor", cachedData);

      if (!cachedData?.value) {
        return event;
      }
      const { lastModified } = cachedData;
      const tags = getTagsFromValue(cachedData.value);

      // Check if the cache entry has been revalidated: it must not be used
      const isRevalidated =
        !cachedData.shouldBypassTagCache &&
        (cachedData.value.type === "app" ||
          cachedData.value.type === "route") &&
        (await hasBeenRevalidated(cacheKey, tags, cachedData));

      // Check if the cache entry is stale (valid but needs background revalidation)
      const isStaleFromTag =
        !isRevalidated &&
        !cachedData.shouldBypassTagCache &&
        (await isStale(cacheKey, tags, lastModified ?? Date.now()));

      // Computed once, after the tag cache has been checked, so that the reported verdict,
      // the response headers and the revalidation queue all agree.
      const timing = getCacheTiming(
        localizedPath,
        cachedData.value.revalidate,
        lastModified,
      );

      await reportTagCacheResult(cachedData, {
        hasBeenRevalidated: isRevalidated,
        isStaleFromTag,
        isStaleFromTime: timing.isStaleFromTime,
      });

      if (isRevalidated) {
        return event;
      }

      const host = event.headers.host;
      switch (cachedData?.value?.type) {
        case "app":
        case "page": {
          const result = await generateResult(
            event,
            timing,
            cachedData.value,
            lastModified,
            isStaleFromTag,
            revalidationPath,
            cacheKey,
          );
          // The cache entry can not serve this request, fallback to the server.
          return result ?? event;
        }
        case "redirect": {
          const cacheControl = await computeCacheControl(
            timing,
            "",
            host,
            lastModified,
            isStaleFromTag,
            revalidationPath,
            cacheKey,
          );
          const storedHeaders = getCachedResponseHeaders(
            cachedData.value.meta?.headers,
          );
          return {
            type: "core",
            statusCode: cachedData.value.meta?.status ?? 307,
            body: emptyReadableStream(),
            headers: {
              ...storedHeaders,
              ...cacheControl,
              [CACHE_CONTROL_HEADER]: resolveCacheControl(
                storedHeaders[CACHE_CONTROL_HEADER],
                cacheControl[CACHE_CONTROL_HEADER],
              ),
            },
            isBase64Encoded: false,
          };
        }
        case "route": {
          const cacheControl = await computeCacheControl(
            timing,
            cachedData.value.body,
            host,
            lastModified,
            isStaleFromTag,
            revalidationPath,
            cacheKey,
          );

          const isBinary = isBinaryContentType(
            String(cachedData.value.meta?.headers?.["content-type"]),
          );

          const statusCode = computeStatusCode(
            event.rewriteStatusCode,
            cachedData.value.meta?.status,
          );
          const headers: Record<string, string | string[]> = {
            ...cacheControl,
            ...getCachedResponseHeaders(cachedData.value.meta?.headers),
            vary: VARY_HEADER,
          };
          // See the note in `generateResult`.
          fixCacheControlForError(headers, statusCode);
          return {
            type: "core",
            statusCode,
            body: toReadableStream(cachedData.value.body, isBinary),
            headers,
            isBase64Encoded: isBinary,
          };
        }
        default:
          return event;
      }
    } catch (e) {
      debug("Error while fetching cache", e);
      // In case of error we fallback to the server
      return event;
    }
  }
  return event;
}
