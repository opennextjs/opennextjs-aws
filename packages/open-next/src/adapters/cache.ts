import type {
  CacheControl,
  CacheHandlerValue,
  IncrementalCacheContext,
  IncrementalCacheValue,
} from "types/cache";
import type { CacheValue } from "types/overrides";
import {
  getStaleLastModified,
  getTagsFromValue,
  hasBeenRevalidated,
  isStale,
  reportTagCacheResult,
  writeTags,
} from "utils/cache";
import { isBinaryContentType } from "../utils/binary";
import { CACHE_TAGS_HEADER } from "../utils/cacheHeaders";
import {
  getPathFromRouteCacheKey,
  useRouteCacheKeys,
} from "../utils/routeCacheKey";
import { compareSemver } from "../utils/semver";
import { debug, error, warn } from "./logger";

export const SOFT_TAG_PREFIX = "_N_T_/";

function isFetchCache(
  options?:
    | boolean
    | {
        fetchCache?: boolean;
        kindHint?: "app" | "pages" | "fetch";
        kind?: "FETCH";
      },
): boolean {
  if (typeof options === "boolean") {
    return options;
  }
  if (typeof options === "object") {
    return (
      options.kindHint === "fetch" ||
      options.fetchCache ||
      options.kind === "FETCH"
    );
  }
  return false;
}

/**
 * Returns the lifetime to report to Next.js for a cache entry.
 *
 * Next.js takes it from a per-route record that only the instance which rendered the page
 * has filled, with the prerender manifest as a fallback. A page rendered on demand by a
 * dynamic route is in neither, and Next.js then falls back to `revalidate: 1`. The
 * lifetime stored with the entry fills that gap.
 *
 * A stale entry is signalled by offsetting `lastModified` by `revalidate` (see
 * `getStaleLastModified`), which needs a numeric `revalidate`. Without one, Next.js would use
 * its own lifetime: `revalidate: false` serves the entry as a hit, and the `expire` of the
 * prerender manifest turns it into a blocking revalidation. `{ revalidate: 1 }` is reported
 * instead, Next.js records the actual lifetime again when the entry is re-rendered.
 *
 * @param value The cache entry
 * @param isEntryStale Whether the tag cache reported the entry as stale
 * @returns The lifetime to report, or `undefined` to leave it to Next.js
 */
function getCacheControl(
  { revalidate, expire }: CacheValue<"cache">,
  isEntryStale: boolean,
): CacheControl | undefined {
  if (isEntryStale && typeof revalidate !== "number") {
    return { revalidate: 1 };
  }
  // A build time entry has no stored lifetime, the prerender manifest has it.
  if (revalidate === undefined) {
    return undefined;
  }
  return { revalidate, expire };
}

// `null` until the module is loaded, `undefined` when it can not be loaded.
let sharedCacheControls: Map<string, CacheControl> | undefined | null = null;

/**
 * Returns the map Next.js keeps the lifetime of routes in.
 *
 * The module is loaded lazily, and only once: a static import would pull `next` into the
 * external middleware bundle. `next` is external to the compiled cache handler, so this is
 * the map the server reads.
 *
 * @returns The map, or `undefined` when the module can not be loaded
 */
async function getSharedCacheControls() {
  if (sharedCacheControls === null) {
    try {
      const { SharedCacheControls } = await import(
        "next/dist/server/lib/incremental-cache/shared-cache-controls.external.js"
      );
      // `cacheControls` is only private to TypeScript.
      sharedCacheControls = (
        SharedCacheControls as unknown as {
          cacheControls: Map<string, CacheControl>;
        }
      ).cacheControls;
    } catch (e) {
      debug("Failed to load the Next.js cache controls", e);
      sharedCacheControls = undefined;
    }
  }
  return sharedCacheControls;
}

/**
 * Records the lifetime of a cache entry where Next.js < 16.4 reads it.
 *
 * Next.js 16.4+ reads the `cacheControl` returned by `get()` instead. The map is keyed by
 * route cache key, which is the key passed to the cache handler. Versions without route
 * cache keys are skipped. Like 16.4, the lifetime of the entry overwrites the recorded one.
 *
 * @param key The key of the cache entry
 * @param cacheControl The lifetime to record
 */
async function recordCacheControl(key: string, cacheControl?: CacheControl) {
  const nextVersion = globalThis.nextVersion;
  if (
    !cacheControl ||
    compareSemver(nextVersion, ">=", "16.4.0") ||
    !useRouteCacheKeys(nextVersion)
  ) {
    return;
  }
  (await getSharedCacheControls())?.set(key, cacheControl);
}

// We need to use globalThis client here as this class can be defined at load time in next 12 but client is not available at load time
export default class Cache {
  public async get(
    key: string,
    // fetchCache is for next 13.5 and above, kindHint is for next 14 and above and boolean is for earlier versions
    options?:
      | boolean
      | {
          fetchCache?: boolean;
          kindHint?: "app" | "pages" | "fetch";
          tags?: string[];
          softTags?: string[];
          kind?: "FETCH";
          isFallback?: boolean;
        },
  ) {
    if (globalThis.openNextConfig.dangerous?.disableIncrementalCache) {
      return null;
    }

    const softTags = typeof options === "object" ? options.softTags : [];
    const tags = typeof options === "object" ? options.tags : [];
    if (isFetchCache(options)) {
      return this.getFetchCache(key, softTags, tags);
    }
    const store = globalThis.__openNextAls.getStore();
    if (store?.isFallbackShellRevalidation) {
      // A miss for every page lookup makes Next.js prerender the fallback shell of the route
      debug("Fallback shell revalidation, cache miss for", key);
      return null;
    }
    if (store && typeof options === "object" && options.isFallback) {
      store.fallbackShellKey = key;
    }
    return this.getIncrementalCache(key);
  }

  async getFetchCache(key: string, softTags?: string[], tags?: string[]) {
    debug("get fetch cache", { key, softTags, tags });
    try {
      const cachedEntry = await globalThis.incrementalCache.get(key, "fetch");

      if (cachedEntry?.value === undefined) return null;

      const _tags = [...(tags ?? []), ...(softTags ?? [])];
      const _lastModified = cachedEntry.lastModified ?? Date.now();
      const _hasBeenRevalidated = cachedEntry.shouldBypassTagCache
        ? false
        : await hasBeenRevalidated(key, _tags, cachedEntry);

      if (_hasBeenRevalidated) {
        await reportTagCacheResult(cachedEntry, {
          hasBeenRevalidated: true,
          isStaleFromTag: false,
        });
        return null;
      }

      // For cases where we don't have tags, we need to ensure that the soft tags are not being revalidated
      // We only need to check for the path as it should already contain all the tags
      if ((tags ?? []).length === 0) {
        // Then we need to find the path for the given key
        const path = softTags?.find(
          (tag) =>
            tag.startsWith(SOFT_TAG_PREFIX) &&
            !tag.endsWith("layout") &&
            !tag.endsWith("page"),
        );
        if (path) {
          const hasPathBeenUpdated = cachedEntry.shouldBypassTagCache
            ? false
            : await hasBeenRevalidated(
                path.replace(SOFT_TAG_PREFIX, ""),
                [],
                cachedEntry,
              );
          if (hasPathBeenUpdated) {
            // In case the path has been revalidated, we don't want to use the fetch cache
            await reportTagCacheResult(cachedEntry, {
              hasBeenRevalidated: true,
              isStaleFromTag: false,
            });
            return null;
          }
        }
      }

      const _isStale = cachedEntry.shouldBypassTagCache
        ? false
        : await isStale(key, _tags, _lastModified);

      await reportTagCacheResult(cachedEntry, {
        hasBeenRevalidated: false,
        isStaleFromTag: _isStale,
      });

      return {
        lastModified: _isStale ? 1 : _lastModified,
        value: cachedEntry.value,
      } as CacheHandlerValue;
    } catch (e) {
      // We can usually ignore errors here as they are usually due to cache not being found
      debug("Failed to get fetch cache", e);
      return null;
    }
  }

  /**
   * Reads a page or route entry from the incremental cache.
   *
   * The first entry returned for a request is recorded in the request store, for the
   * revalidation queue.
   *
   * @param key The cache key.
   * @return The value for Next.js, or `null` for a miss (including when the read fails).
   */
  async getIncrementalCache(key: string): Promise<CacheHandlerValue | null> {
    try {
      const cachedEntry = await globalThis.incrementalCache.get(key, "cache");

      if (!cachedEntry?.value) {
        return null;
      }

      const cacheData = cachedEntry.value;

      if (
        cacheData.type === "notFound" &&
        globalThis.openNextConfig.cachePagesNotFound === false
      ) {
        // An entry written before `cachePagesNotFound` was disabled
        return null;
      }

      const tags = getTagsFromValue(cacheData);
      const entryLastModified = cachedEntry.lastModified ?? Date.now();
      const _hasBeenRevalidated = cachedEntry.shouldBypassTagCache
        ? false
        : await hasBeenRevalidated(key, tags, cachedEntry);
      if (_hasBeenRevalidated) {
        await reportTagCacheResult(cachedEntry, {
          hasBeenRevalidated: true,
          isStaleFromTag: false,
        });
        return null;
      }

      const _isStale = cachedEntry.shouldBypassTagCache
        ? false
        : await isStale(key, tags, entryLastModified);

      await reportTagCacheResult(cachedEntry, {
        hasBeenRevalidated: false,
        isStaleFromTag: _isStale,
      });

      const _cacheControl = getCacheControl(cacheData, _isStale);
      await recordCacheControl(key, _cacheControl);

      const value = this.toCacheHandlerValue(
        key,
        cacheData,
        _isStale
          ? getStaleLastModified(cacheData.revalidate)
          : entryLastModified,
        _cacheControl,
      );

      const store = globalThis.__openNextAls.getStore();
      if (value !== null && store && store.lastModified === undefined) {
        // The real time of the entry is kept for the revalidation queue, not the offset value
        // reported to Next.js for a stale entry.
        // Only the first entry returned for a request is recorded: a subsequent read (i.e. the
        // custom `/404` page rendered for a cached `notFound` entry) must not overwrite it.
        store.lastModified = entryLastModified;
      }

      return value;
    } catch (e) {
      // We can usually ignore errors here as they are usually due to cache not being found
      debug("Failed to get body cache", e);
      return null;
    }
  }

  /**
   * Converts an incremental cache entry to the value returned to Next.js.
   *
   * @param key The cache key, used in the warnings.
   * @param cacheData The stored entry.
   * @param lastModified The last modified time returned to Next.js.
   * @param cacheControl The lifetime of the entry.
   * @return The value, or `null` when the entry can not be used and must be a miss.
   */
  private toCacheHandlerValue(
    key: string,
    cacheData: CacheValue<"cache">,
    lastModified: number,
    cacheControl: CacheControl | undefined,
  ): CacheHandlerValue | null {
    const meta = cacheData.meta;
    if (cacheData?.type === "route") {
      return {
        lastModified,
        cacheControl,
        value: {
          kind: compareSemver(globalThis.nextVersion, ">=", "15.0.0")
            ? "APP_ROUTE"
            : "ROUTE",
          body: Buffer.from(
            cacheData.body ?? Buffer.alloc(0),
            isBinaryContentType(String(meta?.headers?.["content-type"]))
              ? "base64"
              : "utf8",
          ),
          status: meta?.status,
          headers: meta?.headers,
        },
      } as CacheHandlerValue;
    }
    if (cacheData?.type === "page" || cacheData?.type === "app") {
      // Without the html there is no valid value to return, so we report a miss and let
      // the server render the page. Next.js behaves the same way, its file system cache
      // reads the `.html` file first and turns a read failure into a miss.
      //
      // The check is on `undefined` and not on falsiness because an empty string is a
      // valid value: a PPR route with an empty static shell has an empty `.html` file.
      if (cacheData.html === undefined) {
        warn("No html in the cache entry", key);
        return null;
      }
      if (
        compareSemver(globalThis.nextVersion, ">=", "15.0.0") &&
        cacheData?.type === "app"
      ) {
        const segmentData = new Map<string, Buffer>();
        if (cacheData.segmentData) {
          for (const [segmentPath, segmentContent] of Object.entries(
            cacheData.segmentData ?? {},
          )) {
            segmentData.set(segmentPath, Buffer.from(segmentContent));
          }
        }
        return {
          lastModified,
          cacheControl,
          value: {
            kind: "APP_PAGE",
            html: cacheData.html,
            // `rsc` is absent when the build collected neither a `.rsc` nor a
            // `.prefetch.rsc` file, see `CachedFile`. An undefined value is expected: the
            // Next.js file system cache also leaves `rscData` undefined for fallback
            // shells, and on 16.2+ for postponed PPR routes.
            rscData:
              cacheData.rsc === undefined
                ? undefined
                : Buffer.from(cacheData.rsc),
            status: meta?.status,
            headers: meta?.headers,
            postponed: meta?.postponed,
            segmentData,
          },
        } as CacheHandlerValue;
      }
      const pageData =
        cacheData.type === "page" ? cacheData.json : cacheData.rsc;
      // Only reachable for an app page on Next.js < 15, where an absent `rsc` leaves us
      // without any page data to return.
      if (pageData === undefined) {
        warn("No page data in the cache entry", key);
        return null;
      }
      return {
        lastModified,
        cacheControl,
        value: {
          kind: compareSemver(globalThis.nextVersion, ">=", "15.0.0")
            ? "PAGES"
            : "PAGE",
          html: cacheData.html,
          pageData,
          status: meta?.status,
          headers: meta?.headers,
        },
      } as CacheHandlerValue;
    }
    if (cacheData?.type === "redirect") {
      return {
        lastModified,
        cacheControl,
        value: {
          kind: "REDIRECT",
          props: cacheData.props,
        },
      } as CacheHandlerValue;
    }
    if (cacheData?.type === "notFound") {
      // Next.js serves an entry with a `null` value as a cached not found and
      // applies its normal staleness checks to it.
      return {
        lastModified,
        cacheControl,
        value: null,
      };
    }
    warn("Unknown cache type", cacheData);
    return null;
  }

  async set(
    key: string,
    data?: IncrementalCacheValue,
    ctx?: IncrementalCacheContext,
  ): Promise<void> {
    if (globalThis.openNextConfig.dangerous?.disableIncrementalCache) {
      return;
    }
    const store = globalThis.__openNextAls.getStore();
    if (store?.isFallbackShellRevalidation && data?.kind !== "FETCH") {
      await this.writeFallbackShell(store, key, data, ctx);
      return;
    }
    const writePromise = this.writeCache(key, data, ctx).then(() => {});

    // Next.js ignores some cache handler results and does not reliably retain
    // FETCH writes created during a Server Action Flight render. Register every
    // write with the request runner before preserving FETCH's awaited behavior.
    if (store !== undefined) {
      store.pendingPromiseRunner.add(writePromise);
    }
    if (data?.kind === "FETCH" || store === undefined) {
      await writePromise;
    }
  }

  /**
   * Writes the fallback shell during a fallback shell revalidation.
   *
   * Only the shell is written: the requested path is a placeholder for the queue, its entry (i.e.
   * the upgrade scheduled by `partialPrefetching`) is skipped. The write is awaited so that the
   * response reports whether the shell was stored, see `addRevalidatedHeader`.
   *
   * @param store The request store
   * @param key The cache key
   * @param data The value to write
   * @param ctx The context passed by Next.js
   */
  private async writeFallbackShell(
    store: NonNullable<ReturnType<typeof globalThis.__openNextAls.getStore>>,
    key: string,
    data?: IncrementalCacheValue,
    ctx?: IncrementalCacheContext,
  ): Promise<void> {
    if (typeof ctx !== "object" || !("isFallback" in ctx) || !ctx.isFallback) {
      debug("Fallback shell revalidation, skipped the write of", key);
      return;
    }
    store.isFallbackShellStored = await this.writeCache(key, data, ctx);
  }

  /**
   * Writes an entry to the incremental cache.
   *
   * @returns Whether the entry was written. Errors are logged and not thrown.
   */
  private async writeCache(
    key: string,
    data?: IncrementalCacheValue,
    ctx?: IncrementalCacheContext,
  ): Promise<boolean> {
    try {
      const cacheControl = this.extractCacheControlForSet(ctx);
      if (data === null || data === undefined) {
        // Next.js sets a `null` value for a page whose `getStaticProps` returned
        // `notFound: true`, and keeps it as a cached not found.
        if (globalThis.openNextConfig.cachePagesNotFound === false) {
          await globalThis.incrementalCache.delete(key);
        } else {
          await globalThis.incrementalCache.set(
            key,
            { type: "notFound", ...cacheControl },
            "cache",
          );
        }
      } else {
        switch (data.kind) {
          case "ROUTE":
          case "APP_ROUTE": {
            const { body, status, headers } = data;
            await globalThis.incrementalCache.set(
              key,
              {
                type: "route",
                body: body.toString(
                  isBinaryContentType(String(headers["content-type"]))
                    ? "base64"
                    : "utf8",
                ),
                meta: {
                  status,
                  headers,
                },
                ...cacheControl,
              },
              "cache",
            );
            break;
          }
          case "PAGE":
          case "PAGES": {
            const { html, pageData, status, headers } = data;
            const isAppPath = typeof pageData === "string";
            if (isAppPath) {
              await globalThis.incrementalCache.set(
                key,
                {
                  type: "app",
                  html,
                  rsc: pageData,
                  meta: {
                    status,
                    headers,
                  },
                  ...cacheControl,
                },
                "cache",
              );
            } else {
              await globalThis.incrementalCache.set(
                key,
                {
                  type: "page",
                  html,
                  json: pageData,
                  ...cacheControl,
                },
                "cache",
              );
            }
            break;
          }
          case "APP_PAGE": {
            const { html, rscData, headers, status, segmentData, postponed } =
              data;
            const segmentToWrite: Record<string, string> = {};
            if (segmentData) {
              for (const [
                segmentPath,
                segmentContent,
              ] of segmentData.entries()) {
                segmentToWrite[segmentPath] = segmentContent.toString("utf8");
              }
            }
            await globalThis.incrementalCache.set(
              key,
              {
                type: "app",
                html,
                rsc: rscData?.toString("utf8"),
                meta: {
                  status,
                  headers,
                  postponed,
                },
                ...cacheControl,
                segmentData: segmentData ? segmentToWrite : undefined,
              },
              "cache",
            );
            break;
          }
          case "FETCH":
            await globalThis.incrementalCache.set(key, data, "fetch");
            break;
          case "REDIRECT":
            await globalThis.incrementalCache.set(
              key,
              {
                type: "redirect",
                props: data.props,
                ...cacheControl,
              },
              "cache",
            );
            break;
          case "IMAGE":
            // Not implemented
            break;
        }
      }

      await this.updateTagsOnSet(key, data, ctx);
      debug("Finished setting cache");
      return true;
    } catch (e) {
      error("Failed to set cache", e);
      return false;
    }
  }

  /**
   * Revalidates cache entries associated with one or more tags.
   *
   * The tag cache is updated before the CDN is invalidated. CDN handlers that
   * support tag invalidation receive the original tags; other handlers retain
   * the existing path-based invalidation behavior.
   *
   * @param tags Tags whose cache entries should be revalidated.
   * @param durations Optional stale and expiry durations.
   * @returns A promise that resolves when revalidation is complete.
   */
  public async revalidateTag(
    tags: string | string[],
    durations?: { expire?: number },
  ) {
    const config = globalThis.openNextConfig.dangerous;
    if (config?.disableTagCache || config?.disableIncrementalCache) {
      return;
    }
    const _tags = Array.isArray(tags) ? tags : [tags];
    if (_tags.length === 0) {
      return;
    }

    try {
      const cdnInvalidationHandler = globalThis.cdnInvalidationHandler;

      if (globalThis.tagCache.mode === "nextMode") {
        const now = Date.now();
        const tagsToWrite = _tags.map((tag) => {
          if (durations) {
            // Use provided durations
            return {
              tag,
              stale: now,
              expire:
                durations.expire !== undefined
                  ? now + durations.expire * 1000
                  : undefined,
            };
          }
          // Immediate expiration, default behavior before next 16, now only with {expire: 0}
          return {
            tag,
            expire: now,
          };
        });

        await writeTags(tagsToWrite);
        if (cdnInvalidationHandler.invalidateTags) {
          await cdnInvalidationHandler.invalidateTags(_tags);
        } else {
          const paths =
            (await globalThis.tagCache.getPathsByTags?.(_tags)) ?? [];
          if (paths.length > 0) {
            // Fixed Next.js releases store route-scoped cache keys in the tag cache.
            await cdnInvalidationHandler.invalidatePaths(
              paths.map(getPathFromRouteCacheKey).map((path) => ({
                initialPath: path,
                rawPath: path,
                resolvedRoutes: [
                  {
                    route: path,
                    // TODO: ideally here we should check if it's an app router page or route
                    type: "app",
                  },
                ],
              })),
            );
          }
        }
        return;
      }

      for (const tag of _tags) {
        debug("revalidateTag", tag);
        // Find all keys with the given tag
        const paths = await globalThis.tagCache.getByTag(tag);
        debug("Items", paths);
        const now = Date.now();
        const toInsert = paths.map((path) => {
          const baseEntry = { path, tag };
          if (durations) {
            // Use provided durations
            return {
              ...baseEntry,
              stale: now,
              expire:
                durations.expire !== undefined
                  ? now + durations.expire * 1000
                  : undefined,
            };
          }
          // Default behavior: immediate expiration
          return {
            ...baseEntry,
            expire: now,
          };
        });

        // If the tag is a soft tag, we should also revalidate the hard tags
        if (tag.startsWith(SOFT_TAG_PREFIX)) {
          for (const path of paths) {
            // We need to find all hard tags for a given path
            const _tags = await globalThis.tagCache.getByPath(path);
            const hardTags = _tags.filter(
              (t) => !t.startsWith(SOFT_TAG_PREFIX),
            );
            // For every hard tag, we need to find all paths and revalidate them
            for (const hardTag of hardTags) {
              const _paths = await globalThis.tagCache.getByTag(hardTag);
              debug({ hardTag, _paths });
              toInsert.push(
                ..._paths.map((path) => {
                  const baseEntry = { path, tag: hardTag };
                  if (durations) {
                    return {
                      ...baseEntry,
                      stale: now,
                      expire:
                        durations.expire !== undefined
                          ? now + durations.expire * 1000
                          : undefined,
                    };
                  }
                  return {
                    ...baseEntry,
                    expire: now,
                  };
                }),
              );
            }
          }
        }

        // Update all keys with the given tag with revalidatedAt set to now
        await writeTags(toInsert);

        if (cdnInvalidationHandler.invalidateTags) {
          continue;
        }

        // We can now invalidate all paths in the CDN
        // This only applies to `revalidateTag`, not to `res.revalidate()`
        const uniquePaths = Array.from(
          new Set(
            toInsert
              // We need to filter fetch cache key as they are not in the CDN
              .filter((t) => t.tag.startsWith(SOFT_TAG_PREFIX))
              // Fixed Next.js releases store route-scoped cache keys in the tag cache.
              .map((t) => getPathFromRouteCacheKey(`/${t.path}`)),
          ),
        );
        if (uniquePaths.length > 0) {
          await cdnInvalidationHandler.invalidatePaths(
            uniquePaths.map((path) => ({
              initialPath: path,
              rawPath: path,
              resolvedRoutes: [
                {
                  route: path,
                  // TODO: ideally here we should check if it's an app router page or route
                  type: "app",
                },
              ],
            })),
          );
        }
      }
      if (cdnInvalidationHandler.invalidateTags) {
        await cdnInvalidationHandler.invalidateTags(_tags);
      }
    } catch (e) {
      error("Failed to revalidate tag", e);
    }
  }

  // TODO: We should delete/update tags in this method
  // This will require an update to the tag cache interface
  private async updateTagsOnSet(
    key: string,
    data?: IncrementalCacheValue,
    ctx?: IncrementalCacheContext,
  ) {
    if (
      globalThis.openNextConfig.dangerous?.disableTagCache ||
      globalThis.tagCache.mode === "nextMode" ||
      // Here it means it's a delete
      !data
    ) {
      return;
    }
    // Write derivedTags to the tag cache
    // If we use an in house version of getDerivedTags in build we should use it here instead of next's one
    // `x-next-cache-tags` is always a comma separated string: Next.js sets it from
    // `metadata.fetchTags`, which is a string. The header type allows an array because it
    // is shared with headers that can legitimately repeat, so we narrow on `typeof` here.
    // Next.js guards the same way when it reads the header back.
    const pageCacheTags =
      data?.kind === "PAGE" || data?.kind === "APP_PAGE"
        ? data.headers?.[CACHE_TAGS_HEADER]
        : undefined;
    const derivedTags: string[] =
      data?.kind === "FETCH"
        ? //@ts-expect-error - On older versions of next, ctx was a number, but for these cases we use data?.data?.tags
          (ctx?.tags ?? data?.data?.tags ?? []) // before version 14 next.js used data?.data?.tags so we keep it for backward compatibility
        : typeof pageCacheTags === "string"
          ? pageCacheTags.split(",")
          : [];
    debug("derivedTags", derivedTags);

    // Get all tags stored in dynamodb for the given key
    // If any of the derived tags are not stored in dynamodb for the given key, write them
    const storedTags = await globalThis.tagCache.getByPath(key);
    const tagsToWrite = derivedTags.filter((tag) => !storedTags.includes(tag));
    if (tagsToWrite.length > 0) {
      await writeTags(
        tagsToWrite.map((tag) => ({
          path: key,
          tag: tag,
          // In case the tags are not there we just need to create them
          // but we don't want them to return from `getLastModified` as they are not stale
          revalidatedAt: 1,
        })),
      );
    }
  }

  /**
   * Returns the lifetime Next.js passed to `set()`.
   *
   * It is stored with the entry so that `get()` can report it. Only the newest context
   * shape carries an `expire`.
   *
   * @param ctx The context passed to `set()`
   * @returns The lifetime, empty when there is none
   */
  private extractCacheControlForSet(
    ctx?: IncrementalCacheContext,
  ): Partial<CacheControl> {
    if (ctx === undefined) {
      return {};
    }
    if (typeof ctx === "number" || ctx === false) {
      return { revalidate: ctx };
    }
    if ("revalidate" in ctx) {
      return { revalidate: ctx.revalidate };
    }
    if ("cacheControl" in ctx) {
      return { ...ctx.cacheControl };
    }
    return {};
  }
}
