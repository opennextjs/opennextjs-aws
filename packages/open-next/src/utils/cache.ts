import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

import type {
  CacheValue,
  NextModeTagCacheWriteInput,
  OriginalTagCacheWriteInput,
  TagCacheResult,
  WithLastModified,
} from "types/overrides";
import { debug, error } from "../adapters/logger";
import { CACHE_TAGS_HEADER } from "./cacheHeaders";
import { compareSemver } from "./semver";

/**
 * Computes the key used to store a composable (`"use cache"`) entry.
 *
 * The cache key provided by Next.js embeds the serialized arguments of the cached function and may
 * contain any UTF-16 string. Storage backends transform keys (path normalization, URL parsing,
 * UTF-8 encoding, ...) which could map distinct Next.js keys to the same stored entry.
 *
 * The storage key is the sha256 of the exact UTF-16 code units of the cache key, as a 64 characters
 * lowercase hex string that every backend can store as is.
 *
 * @param cacheKey The cache key provided by Next.js
 * @returns The key to use for the incremental cache and the tag cache
 */
export function getComposableCacheStorageKey(cacheKey: string): string {
  return createHash("sha256")
    .update(Buffer.from(cacheKey, "utf16le"))
    .digest("hex");
}

/**
 *
 * @param key The key for that specific cache entry
 * @param tags Array of tags associated with that cache entry
 * @param lastModified Time of the last update to the cache entry
 * @returns A boolean indicating whether the cache entry has become stale -
 * A cache entry is considered stale if at least one of its associated tags has been revalidated since the `lastModified` time, but none of them has expired yet.
 * In this case, the cache entry is still valid and can be served, but it should trigger a background revalidation to update the cache.
 */
export async function isStale(
  key: string,
  tags: string[],
  lastModified?: number,
): Promise<boolean> {
  // SWR for revalidateTag has been implemented starting from Next.js 16
  if (!compareSemver(globalThis.nextVersion, ">=", "16.0.0")) {
    return false;
  }
  if (globalThis.openNextConfig.dangerous?.disableTagCache) {
    return false;
  }
  if (globalThis.tagCache.mode === "nextMode") {
    return tags.length === 0
      ? false
      : ((await globalThis.tagCache.isStale?.(tags, lastModified)) ?? false);
  }
  return (await globalThis.tagCache.isStale?.(key, lastModified)) ?? false;
}

/**
 * Next.js has no explicit way for a cache handler to report an entry as stale,
 * the only lever we have is the `lastModified` we hand back to the incremental cache.
 *
 * Up to Next 16.2 we return `1` (i.e. right after the epoch), which is enough for Next to
 * compute `revalidateAfter` in the past and mark the entry as stale.
 * Starting with Next 16.3 the incremental cache also compares `lastModified + expire` to now, and
 * forces a blocking revalidation (`isStale === -1`, surfacing as `x-nextjs-cache: REVALIDATED`)
 * when that is in the past. An epoch based value always trips that check, so from that version on
 * we go back just far enough for the entry to be stale while remaining inside its expire window.
 *
 * @param revalidate The revalidate value stored alongside the cache entry, in seconds
 * @returns The `lastModified` to report to Next.js for a stale entry
 */
export function getStaleLastModified(revalidate?: number | false): number {
  // The `expire` check only exists from Next 16.3, before that the sentinel is what Next expects.
  if (!compareSemver(globalThis.nextVersion, ">=", "16.3.0")) {
    return 1;
  }
  if (typeof revalidate !== "number") {
    // The cache adapter then reports `{ revalidate: 1 }` without `expire` (see `getCacheControl`),
    // so the historical sentinel is still safe here.
    return 1;
  }
  // 1ms past the revalidate window. `expire` is always >= `revalidate`, so the entry is
  // stale without being expired (when both are equal, being expired is the correct outcome).
  return Date.now() - revalidate * 1000 - 1;
}

/**
 * @param key The key for that specific cache entry
 * @param tags Array of tags associated with that cache entry
 * @param cacheEntry The cache entry with its last modified time and value
 * @returns A boolean indicating whether the cache entry has been revalidated -
 * A cache entry is considered revalidated if at least one of its associated tags has been revalidated
 * after the entry's `lastModified` time, meaning the cached data is stale and must be re-fetched.
 * For Next 16+ you need {@link isStale}, to know if a revalidated entry is stale (valid but needs background revalidation) or expired (needs to be re-fetched immediately).
 * Without it, we consider all revalidated entries as expired, which means that they will be re-fetched immediately without a chance to be served stale.
 */
export async function hasBeenRevalidated(
  key: string,
  tags: string[],
  cacheEntry: WithLastModified<CacheValue<any>>,
): Promise<boolean> {
  if (globalThis.openNextConfig.dangerous?.disableTagCache) {
    return false;
  }
  const value = cacheEntry.value;
  if (!value) {
    // We should never reach this point
    return true;
  }
  if ("type" in cacheEntry && cacheEntry.type === "page") {
    return false;
  }
  const lastModified = cacheEntry.lastModified ?? Date.now();
  if (globalThis.tagCache.mode === "nextMode") {
    return tags.length === 0
      ? false
      : await globalThis.tagCache.hasBeenRevalidated(tags, lastModified);
  }
  // TODO: refactor this, we should introduce a new method in the tagCache interface so that both implementations use hasBeenRevalidated
  const _lastModified = await globalThis.tagCache.getLastModified(
    key,
    lastModified,
  );
  return _lastModified === -1;
}

/**
 * Notifies an entry returned by the incremental cache of its tag cache verdict.
 *
 * Calls `entry.onTagCacheResult` when it is defined.
 * Errors thrown by the callback are logged and ignored so that they do not affect how the entry is used.
 *
 * @param entry The entry, as returned by `IncrementalCache.get`
 * @param result The tag cache verdict for the entry
 */
export async function reportTagCacheResult(
  entry: Pick<WithLastModified<unknown>, "onTagCacheResult">,
  result: TagCacheResult,
): Promise<void> {
  try {
    await entry.onTagCacheResult?.(result);
  } catch (e) {
    error("Failed to report the tag cache result", e);
  }
}

export function getTagsFromValue(value?: CacheValue<"cache">) {
  if (!value) {
    return [];
  }
  // The try catch is necessary for older version of next.js that may fail on this
  try {
    const cacheTags =
      value.meta?.headers?.[CACHE_TAGS_HEADER]?.split(",") ?? [];
    return cacheTags;
  } catch (e) {
    return [];
  }
}

/**
 * Computes the key used to deduplicate the tag writes of a request.
 *
 * The timestamps are part of the key: Next.js calls every cache handler with the same tags, which
 * should be written once, but a tag can also be revalidated again later in the same request
 * (i.e. in `after()`). That write must not be skipped, entries cached in between would stay fresh.
 *
 * @param tag The tag to write
 * @returns The deduplication key
 */
function getTagKey(
  tag: string | OriginalTagCacheWriteInput | NextModeTagCacheWriteInput,
): string {
  if (typeof tag === "string") {
    return tag;
  }
  return JSON.stringify({
    tag: tag.tag,
    // Only for `OriginalTagCacheWriteInput`
    ...("path" in tag
      ? { path: tag.path, revalidatedAt: tag.revalidatedAt }
      : {}),
    stale: tag.stale,
    expire: tag.expire,
  });
}

export async function writeTags(
  tags: (string | OriginalTagCacheWriteInput | NextModeTagCacheWriteInput)[],
): Promise<void> {
  const store = globalThis.__openNextAls.getStore();
  debug("Writing tags", tags, store);
  if (!store || globalThis.openNextConfig.dangerous?.disableTagCache) {
    return;
  }
  const tagsToWrite = tags.filter((t) => {
    const tagKey = getTagKey(t);
    const shouldWrite = !store.writtenTags.has(tagKey);
    // We preemptively add the tag to the writtenTags set
    // to avoid repeating the same write in the same request
    if (shouldWrite) {
      store.writtenTags.add(tagKey);
    }
    return shouldWrite;
  });
  if (tagsToWrite.length === 0) {
    return;
  }

  // Here we know that we have the correct type
  await globalThis.tagCache.writeTags(tagsToWrite as any);
}
