import type { OutgoingHttpHeader, OutgoingHttpHeaders } from "node:http";

/**
 * The name of the `cache-control` response header.
 */
export const CACHE_CONTROL_HEADER = "cache-control";

/**
 * The name of the header Next.js uses to report the cache status of a response.
 */
export const NEXTJS_CACHE_HEADER = "x-nextjs-cache";

/**
 * The name of the header Next.js sets on a response with a postponed (PPR) part.
 */
export const NEXT_POSTPONED_HEADER = "x-nextjs-postponed";

/**
 * The name of the header OpenNext uses to report the cache status of a response
 * served by the cache interceptor.
 */
export const OPEN_NEXT_CACHE_HEADER = "x-opennext-cache";

/**
 * The name of the header OpenNext sets on the response to an ISR revalidation request, i.e. one
 * with `x-isr: 1` and the preview mode id (see `isISRRevalidationRequest`).
 *
 * The revalidation function requires it to accept a response with a postponed (PPR) part as a
 * success: Next.js omits `x-nextjs-cache` on those responses, so without it a request that did not
 * regenerate the page (e.g. with a wrong preview mode id) could not be told apart. Other queues
 * (e.g. Cloudflare's) can check it the same way.
 */
export const OPEN_NEXT_REVALIDATED_HEADER = "x-opennext-revalidated";

/**
 * The query param that marks a queued revalidation of a fallback shell.
 *
 * A path outside `generateStaticParams` is served from the fallback shell of its route (a cache key
 * such as `/x/[id]`, not a URL). The queue revalidates the shell through a path it served, marked
 * with this param. It is only honored on a verified ISR revalidation request.
 */
export const FALLBACK_SHELL_REVALIDATION_PARAM = "_opennext_fallback";

/**
 * The name of the header OpenNext sets on the response to a fallback shell revalidation once the
 * regenerated shell is stored.
 *
 * An older server ignores `FALLBACK_SHELL_REVALIDATION_PARAM` and revalidates the requested path
 * instead, so the revalidation function requires this header for a fallback shell: the message
 * fails and is retried until a server that regenerates the shell handles it.
 */
export const OPEN_NEXT_FALLBACK_REVALIDATED_HEADER =
  "x-opennext-fallback-revalidated";

/**
 * The name of the header Next.js uses to store the tags of a cache entry.
 *
 * Note that `types/cache.ts` repeats the literal, on purpose: it is a types only
 * module and importing a value into it would give it a runtime dependency.
 */
export const CACHE_TAGS_HEADER = "x-next-cache-tags";

/**
 * The name of the header OpenNext uses to mark a request as an ISR revalidation.
 */
export const ISR_HEADER = "x-isr";

/**
 * The name of the header Next.js uses to authorize a revalidation request.
 *
 * Carries the preview mode id from the prerender manifest.
 */
export const PRERENDER_REVALIDATE_HEADER = "x-prerender-revalidate";

/**
 * The `cache-control` OpenNext forces on error responses so that they are never cached.
 *
 * Next.js sets the same value as the default of dynamic pages and on draft mode responses (see
 * `keepsNoStoreCacheControl` in the request context).
 */
export const NO_STORE_CACHE_CONTROL =
  "private, no-cache, no-store, max-age=0, must-revalidate";

/**
 * The cookies Next.js sets to enable the draft mode (App and Pages Router) or the preview mode
 * (Pages Router).
 */
const PREVIEW_MODE_COOKIES = ["__prerender_bypass", "__next_preview_data"];

/**
 * Whether the request carries a draft mode or preview mode cookie.
 *
 * The cookies are not validated against the preview mode id: this is a hint, a request with an
 * invalid cookie is rendered as a regular request by Next.js.
 *
 * @param cookie The `cookie` request header
 * @returns `true` when a draft or preview mode cookie is present
 */
export function hasPreviewModeCookie(cookie: string | undefined): boolean {
  return !!cookie && PREVIEW_MODE_COOKIES.some((name) => cookie.includes(name));
}

/**
 * The unqualified directives that restrict storage (`private`, `no-store`) or reuse (`no-cache`).
 */
const RESTRICTIVE_DIRECTIVES = ["private", "no-store", "no-cache"];

/**
 * Reads the cache directives without treating commas in quoted field lists as separators.
 *
 * @param value The `cache-control` header value
 * @returns Lowercase directives, with quoted arguments elided but still qualified
 */
function cacheDirectives(value: string) {
  return value
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .toLowerCase()
    .split(",")
    .map((directive) => directive.trim());
}

/**
 * Applies a preferred Cache-Control without weakening an existing storage or validation restriction.
 *
 * `no-store` rules out storage, `private` rules out shared storage, and `no-cache` requires
 * validation even by private caches. On conflicts, the policy with `no-store` wins. Otherwise the
 * policy with `private` is kept (the preferred one when both or neither have it, as long as it
 * has a restriction) and `no-cache` is added when only the other one has it.
 *
 * @param existing The existing policy, from the response or the cache entry
 * @param preferred The routing (middleware / `next.config`) or adapter-generated policy
 * @returns The Cache-Control to send
 */
export function resolveCacheControl(
  existing: OutgoingHttpHeader | undefined,
  preferred: OutgoingHttpHeader,
): string {
  const preferredValue = String(preferred);
  if (existing === undefined) {
    return preferredValue;
  }
  const existingValue = String(existing);
  const kept = cacheDirectives(existingValue);
  const wanted = cacheDirectives(preferredValue);
  if (
    !kept.some((directive) => RESTRICTIVE_DIRECTIVES.includes(directive)) ||
    wanted.includes("no-store")
  ) {
    return preferredValue;
  }
  if (kept.includes("no-store")) {
    return existingValue;
  }
  const usePreferred =
    wanted.includes("private") ||
    (!kept.includes("private") && wanted.includes("no-cache"));
  const [value, directives] = usePreferred
    ? [preferredValue, wanted]
    : [existingValue, kept];
  const needsNoCache =
    (kept.includes("no-cache") || wanted.includes("no-cache")) &&
    !directives.includes("no-cache");
  return needsNoCache ? `${value}, no-cache` : value;
}

/**
 * Overrides `cache-control` on error responses so that they are not cached.
 *
 * Next.js attaches cacheable `cache-control` headers to some error responses, and it writes
 * `notFound()` results for ISR routes to the incremental cache. Without this the CDN would hold
 * on to a 404 or a 500 - a transient one, such as a row that is not replicated yet, would stay
 * at the edge for as long as the route's revalidate period, up to a year for an SSG route.
 *
 * Only 404 and 500 are overridden. Any other error status is assumed to be produced by the
 * application, which is then responsible for setting its own cache headers.
 *
 * Set `OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS=true` to opt out and keep the original headers.
 *
 * @param headers The response headers, mutated in place
 * @param statusCode The status code of the response
 */
export function fixCacheControlForError(
  headers: OutgoingHttpHeaders | Record<string, string | string[]>,
  statusCode: number,
) {
  if (process.env.OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS === "true") {
    return;
  }
  if (statusCode === 404 || statusCode === 500) {
    headers[CACHE_CONTROL_HEADER] = NO_STORE_CACHE_CONTROL;
  }
}
