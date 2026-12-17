/* eslint-disable sonarjs/no-duplicate-string */
import Cache, { SOFT_TAG_PREFIX } from "@opennextjs/aws/adapters/cache.js";
import type { CacheControl } from "@opennextjs/aws/types/cache.js";
import { RequestCache } from "@opennextjs/aws/utils/requestCache.js";
import { SharedCacheControls } from "next/dist/server/lib/incremental-cache/shared-cache-controls.external.js";
import { type Mock, vi } from "vitest";

declare global {
  var openNextConfig: {
    dangerous: { disableIncrementalCache?: boolean; disableTagCache?: boolean };
  };
  var nextVersion: string;
}

describe("CacheHandler", () => {
  let cache: Cache;
  // `set` registers writes as detached work on the request's promise runner. Tests that assert
  // on what a write did need to wait for that work.
  let detachedWrites: Promise<unknown>[];
  const awaitDetachedWrites = () => Promise.all(detachedWrites);

  vi.useFakeTimers().setSystemTime("2024-01-02T00:00:00Z");
  const getFetchCacheSpy = vi.spyOn(Cache.prototype, "getFetchCache");
  const getIncrementalCache = vi.spyOn(Cache.prototype, "getIncrementalCache");

  const onTagCacheResult = vi.fn().mockResolvedValue(undefined);

  const incrementalCache = {
    name: "mock",
    get: vi.fn().mockResolvedValue({
      value: {
        type: "route",
        body: "{}",
      },
      lastModified: Date.now(),
      onTagCacheResult,
    }),
    set: vi.fn(),
    delete: vi.fn(),
  };
  globalThis.incrementalCache = incrementalCache;

  const tagCache = {
    name: "mock",
    mode: "original",
    hasBeenRevalidated: vi.fn(),
    getByTag: vi.fn(),
    getByPath: vi.fn(),
    getLastModified: vi
      .fn()
      .mockResolvedValue(new Date("2024-01-02T00:00:00Z").getTime()),
    writeTags: vi.fn(),
    isStale: vi.fn().mockResolvedValue(false),
    getPathsByTags: undefined as Mock | undefined,
  };
  globalThis.tagCache = tagCache;

  const invalidateCdnHandler = {
    name: "mock",
    invalidatePaths: vi.fn(),
    invalidateTags: undefined as Mock | undefined,
  };
  globalThis.cdnInvalidationHandler = invalidateCdnHandler;

  globalThis.__openNextAls = {
    getStore: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Reset the getStore mock to return a fresh Set for each test
    detachedWrites = [];
    (globalThis.__openNextAls.getStore as Mock).mockReturnValue({
      pendingPromiseRunner: {
        withResolvers: vi.fn().mockReturnValue({
          resolve: vi.fn(),
        }),
        add: vi.fn((promise: Promise<unknown>) => {
          detachedWrites.push(promise);
        }),
      },
      writtenTags: new Set(),
    });

    cache = new Cache();

    globalThis.openNextConfig = {
      dangerous: {
        disableIncrementalCache: false,
      },
    };
    globalThis.nextVersion = "14.0.0";
    tagCache.mode = "original";
    tagCache.getPathsByTags = undefined;
    invalidateCdnHandler.invalidateTags = undefined;
  });

  describe("get", () => {
    it("Should return null for cache miss", async () => {
      incrementalCache.get.mockResolvedValueOnce({});

      const result = await cache.get("key");

      expect(result).toBeNull();
    });

    describe("disableIncrementalCache", () => {
      beforeEach(() => {
        globalThis.openNextConfig.dangerous.disableIncrementalCache = true;
      });

      it("Should return null when incremental cache is disabled", async () => {
        const result = await cache.get("key");

        expect(result).toBeNull();
      });

      it("Should not set cache when incremental cache is disabled", async () => {
        globalThis.openNextConfig.dangerous.disableIncrementalCache = true;

        await cache.set("key", { kind: "REDIRECT", props: {} });

        expect(incrementalCache.set).not.toHaveBeenCalled();
      });

      it("Should not delete cache when incremental cache is disabled", async () => {
        globalThis.openNextConfig.dangerous.disableIncrementalCache = true;

        await cache.set("key", undefined);

        expect(incrementalCache.delete).not.toHaveBeenCalled();
      });
    });

    describe("fetch cache", () => {
      it("Should retrieve cache from fetch cache when fetch cache is true (next 13.5+)", async () => {
        await cache.get("key", { fetchCache: true });

        expect(getFetchCacheSpy).toHaveBeenCalled();
      });

      it("Should retrieve cache from fetch cache when hint is fetch (next14)", async () => {
        await cache.get("key", { kindHint: "fetch" });

        expect(getFetchCacheSpy).toHaveBeenCalled();
      });

      describe("next15", () => {
        beforeEach(() => {
          globalThis.nextVersion = "15.0.0";
        });

        it("Should retrieve cache from fetch cache when hint is fetch", async () => {
          await cache.get("key", { kind: "FETCH" });

          expect(getFetchCacheSpy).toHaveBeenCalled();
        });

        it("Should return null when tag cache last modified is -1", async () => {
          tagCache.getLastModified.mockResolvedValueOnce(-1);

          const result = await cache.get("key", { kind: "FETCH" });

          expect(getFetchCacheSpy).toHaveBeenCalled();
          expect(result).toBeNull();
        });

        it("Should return null with nextMode tag cache that has been revalidated", async () => {
          tagCache.mode = "nextMode";
          tagCache.hasBeenRevalidated.mockResolvedValueOnce(true);

          const result = await cache.get("key", {
            kind: "FETCH",
            tags: ["tag"],
          });
          expect(getFetchCacheSpy).toHaveBeenCalled();
          expect(tagCache.hasBeenRevalidated).toHaveBeenCalled();
          expect(result).toBeNull();
        });

        it("Should return null when incremental cache throws", async () => {
          incrementalCache.get.mockRejectedValueOnce(
            new Error("Error retrieving cache"),
          );

          const result = await cache.get("key", { kind: "FETCH" });

          expect(getFetchCacheSpy).toHaveBeenCalled();
          expect(result).toBeNull();
        });
      });

      describe("stale tags", () => {
        beforeEach(() => {
          globalThis.nextVersion = "16.0.0";
        });

        it("Should return lastModified as 1 when tag is stale", async () => {
          tagCache.mode = "nextMode";
          tagCache.hasBeenRevalidated.mockResolvedValueOnce(false);
          tagCache.isStale.mockResolvedValueOnce(true);
          const cachedLastModified = Date.now();
          incrementalCache.get.mockResolvedValueOnce({
            value: {
              kind: "FETCH",
              data: {
                headers: {},
                body: "{}",
                url: "https://example.com",
                status: 200,
              },
            },
            lastModified: cachedLastModified,
          });

          const result = await cache.get("key", {
            kind: "FETCH",
            tags: ["tag1"],
          });

          expect(result).not.toBeNull();
          expect(result?.lastModified).toEqual(1);
        });

        it("Should return original lastModified when tag is not stale", async () => {
          tagCache.mode = "nextMode";
          tagCache.hasBeenRevalidated.mockResolvedValueOnce(false);
          tagCache.isStale.mockResolvedValueOnce(false);
          const cachedLastModified = Date.now();
          incrementalCache.get.mockResolvedValueOnce({
            value: {
              kind: "FETCH",
              data: {
                headers: {},
                body: "{}",
                url: "https://example.com",
                status: 200,
              },
            },
            lastModified: cachedLastModified,
          });

          const result = await cache.get("key", {
            kind: "FETCH",
            tags: ["tag1"],
          });

          expect(result).not.toBeNull();
          expect(result?.lastModified).toEqual(cachedLastModified);
        });

        it("Should not call isStale when shouldBypassTagCache is true", async () => {
          incrementalCache.get.mockResolvedValueOnce({
            value: {
              kind: "FETCH",
              data: {
                headers: {},
                body: "{}",
                url: "https://example.com",
                status: 200,
              },
            },
            lastModified: Date.now(),
            shouldBypassTagCache: true,
          });

          await cache.get("key", { kind: "FETCH", tags: ["tag1"] });

          expect(tagCache.isStale).not.toHaveBeenCalled();
        });
      });

      describe("onTagCacheResult", () => {
        it("Should call onTagCacheResult with hasBeenRevalidated: false and isStaleFromTag: false on cache hit", async () => {
          await cache.get("key", { fetchCache: true });

          expect(onTagCacheResult).toHaveBeenCalledWith({
            hasBeenRevalidated: false,
            isStaleFromTag: false,
          });
        });

        it("Should call onTagCacheResult with hasBeenRevalidated: true when fetch cache is expired", async () => {
          tagCache.getLastModified.mockResolvedValueOnce(-1);

          await cache.get("key", { fetchCache: true });

          expect(onTagCacheResult).toHaveBeenCalledWith({
            hasBeenRevalidated: true,
            isStaleFromTag: false,
          });
        });

        it("Should call onTagCacheResult with hasBeenRevalidated: true when the soft tag path has been revalidated", async () => {
          // The entry key is not revalidated...
          tagCache.getLastModified.mockResolvedValueOnce(Date.now());
          // ...but the path from the soft tags is
          tagCache.getLastModified.mockResolvedValueOnce(-1);

          const result = await cache.get("key", {
            kind: "FETCH",
            softTags: [`${SOFT_TAG_PREFIX}path`],
          });

          expect(result).toBeNull();
          expect(tagCache.getLastModified).toHaveBeenLastCalledWith(
            "path",
            expect.any(Number),
          );
          expect(onTagCacheResult).toHaveBeenCalledOnce();
          expect(onTagCacheResult).toHaveBeenCalledWith({
            hasBeenRevalidated: true,
            isStaleFromTag: false,
          });
        });

        it("Should call onTagCacheResult with isStaleFromTag: true when fetch cache tag is stale (next16)", async () => {
          globalThis.nextVersion = "16.0.0";
          tagCache.mode = "nextMode";
          tagCache.hasBeenRevalidated.mockResolvedValueOnce(false);
          tagCache.isStale.mockResolvedValueOnce(true);
          incrementalCache.get.mockResolvedValueOnce({
            onTagCacheResult,
            value: {
              kind: "FETCH",
              data: {
                headers: {},
                body: "{}",
                url: "https://example.com",
                status: 200,
              },
            },
            lastModified: Date.now(),
          });

          await cache.get("key", { kind: "FETCH", tags: ["tag1"] });

          expect(onTagCacheResult).toHaveBeenCalledWith({
            hasBeenRevalidated: false,
            isStaleFromTag: true,
          });
        });

        it("Should call onTagCacheResult with the unmodified entry before returning it", async () => {
          let returned = false;
          const observed: unknown[] = [];
          const entry = {
            value: {
              kind: "FETCH",
              data: {
                headers: { "x-next-cache-tags": "tag1" },
                body: "{}",
                url: "https://example.com",
                status: 200,
              },
              tags: ["tag1"],
            },
            lastModified: Date.now(),
            onTagCacheResult: vi.fn(async () => {
              observed.push({
                returned,
                value: structuredClone(entry.value),
                lastModified: entry.lastModified,
              });
            }),
          };
          const snapshot = {
            value: structuredClone(entry.value),
            lastModified: entry.lastModified,
          };
          incrementalCache.get.mockResolvedValueOnce(entry);

          await cache.get("key", { kind: "FETCH", tags: ["tag1"] }).then(() => {
            returned = true;
          });

          expect(observed).toEqual([{ returned: false, ...snapshot }]);
        });

        it("Should return the entry when onTagCacheResult throws", async () => {
          onTagCacheResult.mockRejectedValueOnce(new Error("hook error"));

          const result = await cache.get("key", { fetchCache: true });

          expect(result).not.toBeNull();
          expect(onTagCacheResult).toHaveBeenCalledOnce();
        });
      });
    });

    describe("incremental cache", () => {
      it.each(["app", "pages", undefined])(
        "Should retrieve cache from incremental cache when hint is not fetch: %s",
        async (kindHint) => {
          await cache.get("key", { kindHint: kindHint as any });

          expect(getIncrementalCache).toHaveBeenCalled();
        },
      );

      it("Should return null when tag cache last modified is -1", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "route",
          },
          lastModified: Date.now(),
        });
        tagCache.getLastModified.mockResolvedValueOnce(-1);

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(result).toBeNull();
      });

      it("Should return null with nextMode tag cache that has been revalidated", async () => {
        tagCache.mode = "nextMode";
        tagCache.hasBeenRevalidated.mockResolvedValueOnce(true);
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "route",
            meta: {
              headers: {
                "x-next-cache-tags": "tag",
              },
            },
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).toHaveBeenCalled();
        expect(result).toBeNull();
      });

      it("Should return value when cache data type is route", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "route",
            body: "{}",
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(result).toEqual({
          value: {
            kind: "ROUTE",
            body: Buffer.from("{}"),
          },
          lastModified: Date.now(),
        });
      });

      it("Should return base64 encoded value when cache data type is route and content is binary", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "route",
            body: Buffer.from("hello").toString("base64"),
            meta: {
              headers: {
                "content-type": "image/png",
              },
            },
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(result).toEqual({
          value: {
            kind: "ROUTE",
            body: Buffer.from("hello"),
            headers: {
              "content-type": "image/png",
            },
          },
          lastModified: Date.now(),
        });
      });

      it("Should return value when cache data type is app", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "app",
            html: "<html></html>",
            rsc: "rsc",
            meta: {
              status: 200,
            },
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(result).toEqual({
          value: {
            kind: "PAGE",
            html: "<html></html>",
            pageData: "rsc",
            status: 200,
          },
          lastModified: Date.now(),
        });
      });

      it("Should return value when cache data type is page", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "page",
            html: "<html></html>",
            json: {},
            meta: {
              status: 200,
            },
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "pages" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(result).toEqual({
          value: {
            kind: "PAGE",
            html: "<html></html>",
            pageData: {},
            status: 200,
          },
          lastModified: Date.now(),
        });
      });

      it("Should return value when cache data type is app with segmentData and postponed (Next 15+)", async () => {
        globalThis.nextVersion = "15.0.0";
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "app",
            html: "<html></html>",
            rsc: "rsc-data",
            segmentData: {
              segment1: "data1",
              segment2: "data2",
            },
            meta: {
              status: 200,
              headers: { "x-custom": "value" },
              postponed: "postponed-data",
            },
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(result).toEqual({
          value: {
            kind: "APP_PAGE",
            html: "<html></html>",
            rscData: Buffer.from("rsc-data"),
            status: 200,
            headers: { "x-custom": "value" },
            postponed: "postponed-data",
            segmentData: new Map([
              ["segment1", Buffer.from("data1")],
              ["segment2", Buffer.from("data2")],
            ]),
          },
          lastModified: Date.now(),
        });
      });

      // `rsc` is absent from the cache file when the build collected neither a
      // `.rsc` nor a `.prefetch.rsc` file for the entry. Next.js leaves `rscData`
      // undefined for fallback shells and postponed PPR routes as well, see
      // `file-system-cache.ts`, so an undefined value is expected downstream.
      it("Should return an undefined rscData when cache data type is app without rsc (Next 15+)", async () => {
        globalThis.nextVersion = "15.0.0";
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "app",
            html: "<html></html>",
            segmentData: {
              segment1: "data1",
            },
            meta: {
              status: 200,
              postponed: "postponed-data",
            },
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(result).toEqual({
          value: {
            kind: "APP_PAGE",
            html: "<html></html>",
            rscData: undefined,
            status: 200,
            headers: undefined,
            postponed: "postponed-data",
            segmentData: new Map([["segment1", Buffer.from("data1")]]),
          },
          lastModified: Date.now(),
        });
        expect((result as any).value.rscData).toBeUndefined();
      });

      it("Should return an empty rscData when cache data type is app with an empty rsc (Next 15+)", async () => {
        globalThis.nextVersion = "15.0.0";
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "app",
            html: "<html></html>",
            rsc: "",
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        // An empty `rsc` is a payload of its own, only an absent `rsc` maps to `undefined`.
        expect((result as any).value.rscData).toEqual(Buffer.alloc(0));
      });

      it("Should return null when cache data type is app without html (Next 15+)", async () => {
        globalThis.nextVersion = "15.0.0";
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "app",
            rsc: "rsc-data",
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(result).toBeNull();
      });

      it("Should return null when cache data type is page without html", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "page",
            json: {},
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "pages" });

        expect(result).toBeNull();
      });

      // On Next.js < 15 an app page is returned as a `PAGE` whose `pageData` holds the RSC
      // payload, there is nothing to return when `rsc` is absent.
      it("Should return null when cache data type is app without rsc (Next 14)", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "app",
            html: "<html></html>",
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(result).toBeNull();
      });

      it("Should return value when cache data type is redirect", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "redirect",
          },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(result).toEqual({
          value: {
            kind: "REDIRECT",
          },
          lastModified: Date.now(),
        });
      });

      // Next.js reads an entry with a `null` value as a cached `notFound: true`, and
      // applies its own SWR (`isStale: true`) check against `lastModified` and `cacheControl`.
      it("Should return a null value when cache data type is notFound", async () => {
        globalThis.nextVersion = "16.4.1";
        incrementalCache.get.mockResolvedValueOnce({
          value: { type: "notFound", revalidate: 120, expire: 3600 },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "pages" });

        expect(result).toEqual({
          value: null,
          lastModified: Date.now(),
          cacheControl: { revalidate: 120, expire: 3600 },
        });
      });

      it("Should still return the notFound entry when past its revalidate so Next.js serves stale-while-revalidate", async () => {
        globalThis.nextVersion = "16.4.1";
        const staleTime = Date.now() - 121 * 1000;
        incrementalCache.get.mockResolvedValueOnce({
          value: { type: "notFound", revalidate: 120 },
          lastModified: staleTime,
        });

        const result = await cache.get("key", { kindHint: "pages" });

        expect(result).toEqual({
          value: null,
          lastModified: staleTime,
          cacheControl: { revalidate: 120, expire: undefined },
        });
      });

      it("Should keep the first cache hit's lastModified across subsequent reads in the same request", async () => {
        globalThis.nextVersion = "16.4.1";
        const notFoundTime = Date.now() - 121 * 1000;
        const custom404Time = Date.now() - 10 * 1000;
        const store: Record<string, any> = {
          pendingPromiseRunner: {
            withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
          },
          writtenTags: new Set(),
          requestCache: new RequestCache(),
        };
        (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);

        incrementalCache.get
          .mockResolvedValueOnce({
            value: { type: "notFound", revalidate: 120 },
            lastModified: notFoundTime,
          })
          .mockResolvedValueOnce({
            value: { type: "page", html: "<h1>404</h1>", json: {} },
            lastModified: custom404Time,
          });

        await cache.get("/posts/missing", { kindHint: "pages" });
        await cache.get("/404", { kindHint: "pages" });

        expect(store.lastModified).toEqual(notFoundTime);
      });

      it("Should not record an entry returned as a miss in the store", async () => {
        globalThis.nextVersion = "16.4.1";
        const store: Record<string, any> = {
          pendingPromiseRunner: {
            withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
          },
          writtenTags: new Set(),
          requestCache: new RequestCache(),
        };
        (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
        const pageTime = Date.now() - 10 * 1000;

        incrementalCache.get
          // No html: returned as a miss
          .mockResolvedValueOnce({
            value: { type: "page", json: {} },
            lastModified: Date.now() - 20 * 1000,
          })
          .mockResolvedValueOnce({
            value: { type: "page", html: "<h1>page</h1>", json: {} },
            lastModified: pageTime,
          });

        expect(await cache.get("/no-html", { kindHint: "pages" })).toBeNull();
        expect(store.lastModified).toBeUndefined();

        await cache.get("/page", { kindHint: "pages" });
        expect(store.lastModified).toEqual(pageTime);
      });

      // A build time entry: the lifetime comes from the prerender manifest, and without
      // `revalidate` the entry is kept until the next deployment.
      it("Should return a notFound entry without revalidate", async () => {
        globalThis.nextVersion = "16.4.1";
        const entryTime = Date.now() - 365 * 24 * 3600 * 1000;
        incrementalCache.get.mockResolvedValueOnce({
          value: { type: "notFound" },
          lastModified: entryTime,
        });

        const result = await cache.get("key", { kindHint: "pages" });

        expect(result).toEqual({
          value: null,
          lastModified: entryTime,
          cacheControl: undefined,
        });
      });

      // Only in original mode: in next mode, the entry has no tags so it is never stale by tag.
      it("Should return a stale notFound entry when its path is stale by tag", async () => {
        globalThis.nextVersion = "16.4.1";
        tagCache.isStale.mockResolvedValueOnce(true);
        const store: Record<string, any> = {
          pendingPromiseRunner: {
            withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
          },
          writtenTags: new Set(),
          requestCache: new RequestCache(),
        };
        (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
        const entryTime = Date.now();
        incrementalCache.get.mockResolvedValueOnce({
          value: { type: "notFound", revalidate: 120 },
          lastModified: entryTime,
        });

        const result = await cache.get("key", { kindHint: "pages" });

        expect(result).toEqual({
          value: null,
          lastModified: Date.now() - 120 * 1000 - 1,
          cacheControl: { revalidate: 120, expire: undefined },
        });
        expect(store.lastModified).toEqual(entryTime);
      });

      it("Should return null for a notFound entry revalidated in original mode", async () => {
        globalThis.nextVersion = "16.4.1";
        tagCache.getLastModified.mockResolvedValueOnce(-1);
        const store: Record<string, any> = {
          pendingPromiseRunner: {
            withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
          },
          writtenTags: new Set(),
          requestCache: new RequestCache(),
        };
        (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
        incrementalCache.get.mockResolvedValueOnce({
          value: { type: "notFound", revalidate: 120 },
          lastModified: Date.now(),
        });

        const result = await cache.get("key", { kindHint: "pages" });

        expect(tagCache.getLastModified).toHaveBeenCalledWith(
          "key",
          Date.now(),
        );
        expect(result).toBeNull();
        expect(store.lastModified).toBeUndefined();
      });

      it("Should return null for a notFound entry when cachePagesNotFound is false", async () => {
        globalThis.nextVersion = "16.4.1";
        globalThis.openNextConfig.cachePagesNotFound = false;
        incrementalCache.get.mockResolvedValueOnce({
          value: { type: "notFound", revalidate: 120 },
          lastModified: Date.now(),
          onTagCacheResult,
        });

        const result = await cache.get("key", { kindHint: "pages" });

        expect(result).toBeNull();
        expect(onTagCacheResult).not.toHaveBeenCalled();
      });

      it("Should return null when incremental cache fails", async () => {
        incrementalCache.get.mockRejectedValueOnce(new Error("Error"));

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(result).toBeNull();
      });

      describe("stale tags", () => {
        beforeEach(() => {
          globalThis.nextVersion = "16.0.0";
        });

        it("Should keep the entry's lastModified in the store when tag is stale", async () => {
          tagCache.isStale.mockResolvedValueOnce(true);
          const cachedLastModified = Date.now();
          const store: Record<string, any> = {
            pendingPromiseRunner: {
              withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
            },
            writtenTags: new Set(),
            requestCache: new RequestCache(),
          };
          (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
          incrementalCache.get.mockResolvedValueOnce({
            value: { type: "route", body: "{}" },
            lastModified: cachedLastModified,
          });

          const result = await cache.get("key", { kindHint: "app" });

          expect(result).not.toBeNull();
          expect(result?.lastModified).toEqual(1);
          expect(store.lastModified).toEqual(cachedLastModified);
        });

        it("Should set lastModified to 1 when tag is stale before 16.3", async () => {
          tagCache.isStale.mockResolvedValueOnce(true);
          const cachedLastModified = Date.now();
          const store: Record<string, any> = {
            pendingPromiseRunner: {
              withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
            },
            writtenTags: new Set(),
            requestCache: new RequestCache(),
          };
          (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
          incrementalCache.get.mockResolvedValueOnce({
            value: { type: "route", body: "{}", revalidate: 3600 },
            lastModified: cachedLastModified,
          });

          const result = await cache.get("key", { kindHint: "app" });

          expect(result?.lastModified).toEqual(1);
          expect(store.lastModified).toEqual(cachedLastModified);
        });

        it("Should return a lastModified just past the revalidate window when tag is stale from 16.3", async () => {
          globalThis.nextVersion = "16.3.0";
          tagCache.isStale.mockResolvedValueOnce(true);
          const cachedLastModified = Date.now();
          const store: Record<string, any> = {
            pendingPromiseRunner: {
              withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
            },
            writtenTags: new Set(),
            requestCache: new RequestCache(),
          };
          (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
          incrementalCache.get.mockResolvedValueOnce({
            value: { type: "route", body: "{}", revalidate: 3600 },
            lastModified: cachedLastModified,
          });

          const now = Date.now();
          const result = await cache.get("key", { kindHint: "app" });

          // Stale, but still within the expire window - Next would otherwise force a
          // blocking revalidation (`x-nextjs-cache: REVALIDATED`) from 16.3 on.
          expect(result?.lastModified).toBeGreaterThanOrEqual(
            now - 3600 * 1000 - 1,
          );
          expect(result?.lastModified).toBeLessThan(now - 3599 * 1000);
          // The store keeps the entry's real time for the revalidation queue, not the offset reported to Next.
          expect(store.lastModified).toEqual(cachedLastModified);
        });

        it("Should set lastModified to 1 from 16.3 when the entry has no revalidate", async () => {
          globalThis.nextVersion = "16.3.0";
          tagCache.isStale.mockResolvedValueOnce(true);
          const cachedLastModified = Date.now();
          const store: Record<string, any> = {
            pendingPromiseRunner: {
              withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
            },
            writtenTags: new Set(),
            requestCache: new RequestCache(),
          };
          (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
          incrementalCache.get.mockResolvedValueOnce({
            value: { type: "route", body: "{}" },
            lastModified: cachedLastModified,
          });

          const result = await cache.get("key", { kindHint: "app" });

          expect(result?.lastModified).toEqual(1);
          expect(store.lastModified).toEqual(cachedLastModified);
        });

        it("Should set store.lastModified to original lastModified when tag is not stale", async () => {
          tagCache.isStale.mockResolvedValueOnce(false);
          const cachedLastModified = Date.now();
          const store: Record<string, any> = {
            pendingPromiseRunner: {
              withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
            },
            writtenTags: new Set(),
          };
          (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
          incrementalCache.get.mockResolvedValueOnce({
            value: { type: "route", body: "{}" },
            lastModified: cachedLastModified,
          });

          await cache.get("key", { kindHint: "app" });

          expect(store.lastModified).toEqual(cachedLastModified);
        });

        it("Should not call isStale when shouldBypassTagCache is true", async () => {
          incrementalCache.get.mockResolvedValueOnce({
            value: { type: "route", body: "{}" },
            lastModified: Date.now(),
            shouldBypassTagCache: true,
          });

          await cache.get("key", { kindHint: "app" });

          expect(tagCache.isStale).not.toHaveBeenCalled();
        });
      });

      describe("onTagCacheResult", () => {
        it("Should call onTagCacheResult with hasBeenRevalidated: false and isStaleFromTag: false on cache hit", async () => {
          await cache.get("key", { kindHint: "app" });

          expect(onTagCacheResult).toHaveBeenCalledWith({
            hasBeenRevalidated: false,
            isStaleFromTag: false,
          });
        });

        it("Should call onTagCacheResult with hasBeenRevalidated: true when cache is expired", async () => {
          tagCache.getLastModified.mockResolvedValueOnce(-1);
          incrementalCache.get.mockResolvedValueOnce({
            onTagCacheResult,
            value: { type: "route", body: "{}" },
            lastModified: Date.now(),
          });

          await cache.get("key", { kindHint: "app" });

          expect(onTagCacheResult).toHaveBeenCalledWith({
            hasBeenRevalidated: true,
            isStaleFromTag: false,
          });
        });

        it("Should call onTagCacheResult with isStaleFromTag: true when cache tag is stale (next16)", async () => {
          globalThis.nextVersion = "16.0.0";
          tagCache.isStale.mockResolvedValueOnce(true);
          incrementalCache.get.mockResolvedValueOnce({
            onTagCacheResult,
            value: { type: "route", body: "{}" },
            lastModified: Date.now(),
          });

          await cache.get("key", { kindHint: "app" });

          expect(onTagCacheResult).toHaveBeenCalledWith({
            hasBeenRevalidated: false,
            isStaleFromTag: true,
          });
        });

        it("Should call onTagCacheResult without checking the tag cache when shouldBypassTagCache is true", async () => {
          incrementalCache.get.mockResolvedValueOnce({
            onTagCacheResult,
            value: { type: "route", body: "{}" },
            lastModified: Date.now(),
            shouldBypassTagCache: true,
          });

          await cache.get("key", { kindHint: "app" });

          expect(tagCache.getLastModified).not.toHaveBeenCalled();
          expect(tagCache.isStale).not.toHaveBeenCalled();
          expect(onTagCacheResult).toHaveBeenCalledOnce();
          expect(onTagCacheResult).toHaveBeenCalledWith({
            hasBeenRevalidated: false,
            isStaleFromTag: false,
          });
        });

        it("Should not call onTagCacheResult on a cache miss", async () => {
          incrementalCache.get.mockResolvedValueOnce(null);

          const result = await cache.get("key", { kindHint: "app" });

          expect(result).toBeNull();
          expect(onTagCacheResult).not.toHaveBeenCalled();
        });

        it("Should return the entry when onTagCacheResult is not defined", async () => {
          incrementalCache.get.mockResolvedValueOnce({
            value: { type: "route", body: "{}" },
            lastModified: Date.now(),
          });

          const result = await cache.get("key", { kindHint: "app" });

          expect(result).not.toBeNull();
        });

        it("Should report out-of-order verdicts to the callback of the entry they are about", async () => {
          let markRevalidatedCheckStarted!: () => void;
          let resolveRevalidatedCheck!: (value: number) => void;
          const revalidatedCheckStarted = new Promise<void>((resolve) => {
            markRevalidatedCheckStarted = resolve;
          });
          const revalidatedCheck = new Promise<number>((resolve) => {
            resolveRevalidatedCheck = resolve;
          });
          tagCache.getLastModified
            .mockImplementationOnce(() => {
              markRevalidatedCheckStarted();
              return revalidatedCheck;
            })
            .mockResolvedValueOnce(2000);
          const revalidatedCallback = vi.fn().mockResolvedValue(undefined);
          const freshCallback = vi.fn().mockResolvedValue(undefined);
          incrementalCache.get
            .mockResolvedValueOnce({
              value: { type: "route", body: "{}" },
              lastModified: 1000,
              onTagCacheResult: revalidatedCallback,
            })
            .mockResolvedValueOnce({
              value: { type: "route", body: "{}" },
              lastModified: 2000,
              onTagCacheResult: freshCallback,
            });

          const revalidatedRead = cache.get("key", { kindHint: "app" });
          await revalidatedCheckStarted;

          // The second read finishes validation first.
          expect(await cache.get("key", { kindHint: "app" })).not.toBeNull();
          expect(freshCallback).toHaveBeenCalledOnce();
          expect(revalidatedCallback).not.toHaveBeenCalled();

          resolveRevalidatedCheck(-1);
          expect(await revalidatedRead).toBeNull();
          expect(revalidatedCallback).toHaveBeenCalledOnce();
          expect(revalidatedCallback).toHaveBeenCalledWith({
            hasBeenRevalidated: true,
            isStaleFromTag: false,
          });
          expect(freshCallback).toHaveBeenCalledOnce();
          expect(freshCallback).toHaveBeenCalledWith({
            hasBeenRevalidated: false,
            isStaleFromTag: false,
          });
        });

        it("Should call onTagCacheResult with the unmodified entry before returning it", async () => {
          let returned = false;
          const observed: unknown[] = [];
          const entry = {
            value: {
              type: "app",
              html: "<html></html>",
              rsc: "rsc",
              meta: { status: 200, headers: { "x-next-cache-tags": "tag1" } },
              revalidate: 60,
            },
            lastModified: Date.now(),
            onTagCacheResult: vi.fn(async () => {
              observed.push({
                returned,
                value: structuredClone(entry.value),
                lastModified: entry.lastModified,
              });
            }),
          };
          const snapshot = {
            value: structuredClone(entry.value),
            lastModified: entry.lastModified,
          };
          incrementalCache.get.mockResolvedValueOnce(entry);

          await cache.get("key", { kindHint: "app" }).then(() => {
            returned = true;
          });

          expect(observed).toEqual([{ returned: false, ...snapshot }]);
        });

        it("Should return the entry when onTagCacheResult throws", async () => {
          onTagCacheResult.mockRejectedValueOnce(new Error("hook error"));

          const result = await cache.get("key", { kindHint: "app" });

          expect(result).not.toBeNull();
          expect(onTagCacheResult).toHaveBeenCalledOnce();
        });
      });

      describe("cache control", () => {
        // The map Next.js < 16.4 reads the lifetime of routes from.
        const recordedCacheControls = (
          SharedCacheControls as unknown as {
            cacheControls: Map<string, CacheControl>;
          }
        ).cacheControls;
        const SCOPED_KEY = `/route-cache/APP_PAGE/${"a".repeat(64)}/$/isr`;
        const getEntry = (entry: Record<string, unknown>) => {
          incrementalCache.get.mockResolvedValueOnce({
            value: { type: "route", body: "{}", ...entry },
            lastModified: Date.now(),
          });
          return cache.get(SCOPED_KEY, { kindHint: "app" });
        };

        beforeEach(() => {
          globalThis.nextVersion = "16.4.1";
          recordedCacheControls.clear();
        });

        it.each([
          {
            stored: { revalidate: 120, expire: 3600 },
            expected: { revalidate: 120, expire: 3600 },
          },
          { stored: { revalidate: 120 }, expected: { revalidate: 120 } },
          { stored: { revalidate: false }, expected: { revalidate: false } },
          // Build time entries have no stored lifetime
          { stored: {}, expected: undefined },
        ])(
          "Should report $expected for an entry stored with $stored",
          async ({ stored, expected }) => {
            const result = await getEntry(stored);

            expect(result?.cacheControl).toEqual(expected);
          },
        );

        it.each([
          { type: "app", html: "<html></html>", rsc: "rsc" },
          { type: "page", html: "<html></html>", json: {} },
          { type: "redirect", props: {} },
        ])("Should report the lifetime of a $type entry", async (entry) => {
          const result = await getEntry({ ...entry, revalidate: 120 });

          expect(result?.cacheControl).toEqual({ revalidate: 120 });
        });

        it.each([
          {
            stored: { revalidate: 120, expire: 3600 },
            cacheControl: { revalidate: 120, expire: 3600 },
            lastModified: Date.now() - 120_001,
          },
          // Next.js would serve the entry as a hit with `revalidate: false`.
          {
            stored: { revalidate: false },
            cacheControl: { revalidate: 1 },
            lastModified: 1,
          },
          // Next.js would use the `expire` of the prerender manifest and revalidate it
          // in the foreground.
          { stored: {}, cacheControl: { revalidate: 1 }, lastModified: 1 },
        ])(
          "Should report a stale entry stored with $stored as stale",
          async ({ stored, cacheControl, lastModified }) => {
            tagCache.isStale.mockResolvedValueOnce(true);

            const result = await getEntry(stored);

            expect(result?.cacheControl).toStrictEqual(cacheControl);
            expect(result?.lastModified).toEqual(lastModified);
          },
        );

        it("Should not report a lifetime for a fetch entry", async () => {
          incrementalCache.get.mockResolvedValueOnce({
            value: { kind: "FETCH", data: {}, revalidate: 120 },
            lastModified: Date.now(),
          });

          const result = await cache.get(SCOPED_KEY, { kindHint: "fetch" });

          expect(result).not.toHaveProperty("cacheControl");
          expect(recordedCacheControls.size).toEqual(0);
        });

        describe("record for Next.js < 16.4", () => {
          it.each([
            { version: "15.5.28", recorded: true },
            { version: "16.3.8", recorded: true },
            // Next.js reads the returned lifetime
            { version: "16.4.1", recorded: false },
            // The map is not keyed by route cache key
            { version: "15.5.26", recorded: false },
            { version: "16.3.7", recorded: false },
          ])(
            "Should record the lifetime on Next.js $version: $recorded",
            async ({ version, recorded }) => {
              globalThis.nextVersion = version;

              await getEntry({ revalidate: 120, expire: 3600 });

              expect(Object.fromEntries(recordedCacheControls)).toEqual(
                recorded
                  ? { [SCOPED_KEY]: { revalidate: 120, expire: 3600 } }
                  : {},
              );
            },
          );

          it("Should overwrite the recorded lifetime", async () => {
            globalThis.nextVersion = "15.5.28";
            recordedCacheControls.set(SCOPED_KEY, { revalidate: 60 });

            await getEntry({ revalidate: 120, expire: 3600 });

            expect(recordedCacheControls.get(SCOPED_KEY)).toEqual({
              revalidate: 120,
              expire: 3600,
            });
          });

          it("Should not record an entry without lifetime", async () => {
            globalThis.nextVersion = "15.5.28";

            await getEntry({});

            expect(recordedCacheControls.size).toEqual(0);
          });

          it("Should still return the entry when the Next.js map can not be loaded", async () => {
            const sharedCacheControlsModule =
              "next/dist/server/lib/incremental-cache/shared-cache-controls.external.js";
            vi.resetModules();
            vi.doMock(sharedCacheControlsModule, () => {
              throw new Error("Cannot find module");
            });
            try {
              const { default: FreshCache } = await import(
                "@opennextjs/aws/adapters/cache.js"
              );
              globalThis.nextVersion = "15.5.28";
              incrementalCache.get.mockResolvedValueOnce({
                value: { type: "route", body: "{}", revalidate: 120 },
                lastModified: Date.now(),
              });

              const result = await new FreshCache().get(SCOPED_KEY, {
                kindHint: "app",
              });

              expect(result?.cacheControl).toEqual({ revalidate: 120 });
              expect(recordedCacheControls.size).toEqual(0);
            } finally {
              vi.doUnmock(sharedCacheControlsModule);
            }
          });
        });
      });
    });
  });

  describe("set", () => {
    // Next.js sets a `null` value for a page whose `getStaticProps` returns `notFound: true`.
    it.each([null, undefined])(
      "Should store a not found entry when data is %s",
      async (data) => {
        await cache.set("key", data as any, {
          cacheControl: { revalidate: 120, expire: 3600 },
        });
        await awaitDetachedWrites();

        expect(incrementalCache.delete).not.toHaveBeenCalled();
        expect(incrementalCache.set).toHaveBeenCalledWith(
          "key",
          { type: "notFound", revalidate: 120, expire: 3600 },
          "cache",
        );
      },
    );

    it("Should delete the entry for a not found page when cachePagesNotFound is false", async () => {
      globalThis.openNextConfig.cachePagesNotFound = false;

      await cache.set("key", null as any, {
        cacheControl: { revalidate: 120, expire: 3600 },
      });
      await awaitDetachedWrites();

      expect(incrementalCache.set).not.toHaveBeenCalled();
      expect(incrementalCache.delete).toHaveBeenCalledWith("key");
    });

    it("Should set cache when for ROUTE", async () => {
      await cache.set("key", {
        kind: "ROUTE",
        body: Buffer.from("{}"),
        status: 200,
        headers: {},
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        { type: "route", body: "{}", meta: { status: 200, headers: {} } },
        "cache",
      );
    });

    it("Should set cache when for APP_ROUTE", async () => {
      await cache.set("key", {
        kind: "APP_ROUTE",
        body: Buffer.from("{}"),
        status: 200,
        headers: {
          "content-type": "image/png",
        },
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        {
          type: "route",
          body: Buffer.from("{}").toString("base64"),
          meta: { status: 200, headers: { "content-type": "image/png" } },
        },
        "cache",
      );
    });

    it("Should set cache when for PAGE", async () => {
      await cache.set("key", {
        kind: "PAGE",
        html: "<html></html>",
        pageData: {},
        status: 200,
        headers: {},
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        {
          type: "page",
          html: "<html></html>",
          json: {},
        },
        "cache",
      );
    });

    it("Should set cache when for PAGES", async () => {
      await cache.set("key", {
        kind: "PAGES",
        html: "<html></html>",
        pageData: "rsc",
        status: 200,
        headers: {},
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        {
          type: "app",
          html: "<html></html>",
          rsc: "rsc",
          meta: { status: 200, headers: {} },
        },
        "cache",
      );
    });

    it("Should set cache when for APP_PAGE", async () => {
      await cache.set("key", {
        kind: "APP_PAGE",
        html: "<html></html>",
        rscData: Buffer.from("rsc"),
        status: 200,
        headers: {},
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        {
          type: "app",
          html: "<html></html>",
          rsc: "rsc",
          meta: { status: 200, headers: {} },
        },
        "cache",
      );
    });

    it("Should set cache when for APP_PAGE with segmentData and postponed", async () => {
      const segmentData = new Map([
        ["segment1", Buffer.from("data1")],
        ["segment2", Buffer.from("data2")],
      ]);

      await cache.set("key", {
        kind: "APP_PAGE",
        html: "<html></html>",
        rscData: Buffer.from("rsc"),
        status: 200,
        headers: { "x-custom": "value" },
        segmentData,
        postponed: "postponed-data",
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        {
          type: "app",
          html: "<html></html>",
          rsc: "rsc",
          meta: {
            status: 200,
            headers: { "x-custom": "value" },
            postponed: "postponed-data",
          },
          segmentData: {
            segment1: "data1",
            segment2: "data2",
          },
        },
        "cache",
      );
    });

    // `x-next-cache-tags` carries the tags collected during the render, as a comma
    // separated string. Only entries reachable by `revalidateTag` are covered here: an App
    // Router page is a `PAGE` with a string `pageData` before Next 15 and an `APP_PAGE`
    // from Next 15 on. A `PAGE` with an object `pageData` is a Pages Router entry, which
    // `revalidateTag` never reaches.
    it.each([
      {
        cacheKind: "PAGE",
        data: {
          kind: "PAGE" as const,
          html: "<html></html>",
          pageData: "rsc",
          status: 200,
          headers: { "x-next-cache-tags": "existing-tag,new-tag" },
        },
      },
      {
        cacheKind: "APP_PAGE",
        data: {
          kind: "APP_PAGE" as const,
          html: "<html></html>",
          rscData: Buffer.from("rsc"),
          status: 200,
          headers: { "x-next-cache-tags": "existing-tag,new-tag" },
        },
      },
    ])("Should persist cache tags for $cacheKind entries", async ({ data }) => {
      tagCache.getByPath.mockResolvedValueOnce(["existing-tag"]);

      await cache.set("key", data);
      await awaitDetachedWrites();

      expect(tagCache.getByPath).toHaveBeenCalledWith("key");
      expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
      expect(tagCache.writeTags).toHaveBeenCalledWith([
        {
          path: "key",
          tag: "new-tag",
          revalidatedAt: 1,
        },
      ]);
    });

    it("Should set cache when for APP_PAGE without rscData", async () => {
      await cache.set("key", {
        kind: "APP_PAGE",
        html: "<html></html>",
        rscData: undefined,
        status: 200,
        headers: {},
        postponed: "postponed-data",
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        {
          type: "app",
          html: "<html></html>",
          rsc: undefined,
          meta: {
            status: 200,
            headers: {},
            postponed: "postponed-data",
          },
        },
        "cache",
      );
      // `toHaveBeenCalledWith` ignores undefined properties, so we assert on the
      // written value to make sure `rsc` is not serialized.
      expect(incrementalCache.set.mock.calls[0][1].rsc).toBeUndefined();
    });

    it("Should set cache when for APP_PAGE with an empty rscData", async () => {
      await cache.set("key", {
        kind: "APP_PAGE",
        html: "<html></html>",
        rscData: Buffer.alloc(0),
        status: 200,
        headers: {},
      });

      expect(incrementalCache.set.mock.calls[0][1].rsc).toEqual("");
    });

    // `get` maps an absent `rsc` to `undefined` and an empty `rsc` to an empty buffer, so
    // both values written here come back unchanged.
    it.each([
      { rscData: undefined, rsc: undefined },
      { rscData: Buffer.alloc(0), rsc: "" },
    ])(
      "Should round-trip an APP_PAGE with rscData: $rscData",
      async ({ rscData, rsc }) => {
        globalThis.nextVersion = "15.0.0";

        await cache.set("key", {
          kind: "APP_PAGE",
          html: "<html></html>",
          rscData,
          status: 200,
          headers: {},
        });

        const written = incrementalCache.set.mock.calls[0][1];
        expect(written.rsc).toEqual(rsc);

        incrementalCache.get.mockResolvedValueOnce({
          value: written,
          lastModified: Date.now(),
        });
        const result = await cache.get("key", { kindHint: "app" });

        expect((result as any).value.rscData).toEqual(rscData);
      },
    );

    it("Should set cache when for FETCH", async () => {
      await cache.set("key", {
        kind: "FETCH",
        data: {
          headers: {},
          body: "{}",
          url: "https://example.com",
          status: 200,
          tags: [],
        },
        revalidate: 60,
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        {
          kind: "FETCH",
          data: {
            headers: {},
            body: "{}",
            url: "https://example.com",
            status: 200,
            tags: [],
          },
          revalidate: 60,
        },
        "fetch",
      );
    });

    it("Should set cache when for REDIRECT", async () => {
      await cache.set("key", { kind: "REDIRECT", props: {} });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        {
          type: "redirect",
          props: {},
        },
        "cache",
      );
    });

    it.each([
      { ctx: undefined, stored: {} },
      { ctx: 60, stored: { revalidate: 60 } },
      { ctx: false, stored: { revalidate: false } },
      { ctx: { revalidate: 60 }, stored: { revalidate: 60 } },
      {
        ctx: { cacheControl: { revalidate: 120 } },
        stored: { revalidate: 120 },
      },
      {
        ctx: { cacheControl: { revalidate: 120, expire: 3600 } },
        stored: { revalidate: 120, expire: 3600 },
      },
      { ctx: { fetchCache: false }, stored: {} },
    ] as const)(
      "Should store the lifetime from the context $ctx",
      async ({ ctx, stored }) => {
        await cache.set("key", { kind: "REDIRECT", props: {} }, ctx as any);
        await awaitDetachedWrites();

        expect(incrementalCache.set).toHaveBeenCalledWith(
          "key",
          { type: "redirect", props: {}, ...stored },
          "cache",
        );
      },
    );

    it.each([
      { kind: "APP_ROUTE", body: Buffer.from("{}"), status: 200, headers: {} },
      {
        kind: "PAGES",
        html: "<html></html>",
        pageData: {},
        status: 200,
        headers: {},
      },
      {
        kind: "APP_PAGE",
        html: "<html></html>",
        rscData: Buffer.from("rsc"),
        status: 200,
        headers: {},
      },
    ])("Should store the lifetime of a $kind entry", async (data) => {
      globalThis.nextVersion = "16.4.1";
      await cache.set("key", data as any, {
        cacheControl: { revalidate: 120, expire: 3600 },
      });
      await awaitDetachedWrites();

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "key",
        expect.objectContaining({ revalidate: 120, expire: 3600 }),
        "cache",
      );
    });

    it("Should not set cache when for IMAGE (not implemented)", async () => {
      await cache.set("key", {
        kind: "IMAGE",
        etag: "etag",
        buffer: Buffer.from("hello"),
        extension: "png",
      });

      expect(incrementalCache.set).not.toHaveBeenCalled();
    });

    it("Should not throw when set cache throws", async () => {
      incrementalCache.set.mockRejectedValueOnce(new Error("Error"));

      await expect(
        cache.set("key", { kind: "REDIRECT", props: {} }),
      ).resolves.not.toThrow();
    });

    describe("deferred write", () => {
      const deferredWrite = () => {
        let resolve!: () => void;
        const promise = new Promise<void>((r) => {
          resolve = r;
        });
        return { promise, resolve };
      };

      // Only the store write is unresolved, so a few ticks are enough for `set` to reach it.
      const drainMicrotasks = async (ticks = 20) => {
        for (let i = 0; i < ticks; i++) {
          await Promise.resolve();
        }
      };

      it("Should register the write as detached work instead of awaiting it", async () => {
        const write = deferredWrite();
        incrementalCache.set.mockReturnValueOnce(write.promise);
        tagCache.getByPath.mockResolvedValueOnce([]);

        let settled = false;
        const set = cache
          .set("key", {
            kind: "APP_PAGE",
            html: "<html></html>",
            rscData: Buffer.from("rsc"),
            status: 200,
            headers: { "x-next-cache-tags": "new-tag" },
          })
          .then(() => {
            settled = true;
          });

        await drainMicrotasks();

        // `set` is done while the store write is still pending, and the write was handed to the
        // runner instead of the response
        expect(settled).toBe(true);
        expect(incrementalCache.set).toHaveBeenCalled();
        expect(detachedWrites).toHaveLength(1);
        const [handedOver] = detachedWrites;
        expect(tagCache.getByPath).not.toHaveBeenCalled();

        write.resolve();

        // The tags are only updated once the entry is in the store
        await set;
        await expect(handedOver).resolves.toBeUndefined();
        expect(tagCache.getByPath).toHaveBeenCalledWith("key");
        expect(tagCache.writeTags).toHaveBeenCalledWith([
          { path: "key", tag: "new-tag", revalidatedAt: 1 },
        ]);
        expect(incrementalCache.set.mock.invocationCallOrder[0]).toBeLessThan(
          tagCache.writeTags.mock.invocationCallOrder[0] as number,
        );
      });

      it("Should await FETCH writes and register them as detached work", async () => {
        const write = deferredWrite();
        incrementalCache.set.mockReturnValueOnce(write.promise);

        let settled = false;
        const set = cache
          .set("key", {
            kind: "FETCH",
            data: {
              headers: {},
              body: "{}",
              url: "https://example.com",
              status: 200,
              tags: [],
            },
            revalidate: 60,
          })
          .then(() => {
            settled = true;
          });

        await drainMicrotasks();

        expect(settled).toBe(false);
        expect(detachedWrites).toEqual([write.promise]);

        write.resolve();

        await set;
        expect(settled).toBe(true);
      });

      it("Should swallow a failed write instead of rejecting", async () => {
        incrementalCache.set.mockRejectedValueOnce(new Error("Error"));

        await expect(
          cache.set("key", { kind: "REDIRECT", props: {} }),
        ).resolves.not.toThrow();

        // The promise handed to the runner still settles when the write fails
        await expect(awaitDetachedWrites()).resolves.toBeDefined();
        // A failed store write skips the tag update
        expect(tagCache.getByPath).not.toHaveBeenCalled();
      });

      it("Should await the write when there is no request context", async () => {
        (globalThis.__openNextAls.getStore as Mock).mockReturnValue(undefined);
        const write = deferredWrite();
        incrementalCache.set.mockReturnValueOnce(write.promise);

        let settled = false;
        const set = cache
          .set("key", { kind: "REDIRECT", props: {} })
          .then(() => {
            settled = true;
          });

        await drainMicrotasks();

        expect(incrementalCache.set).toHaveBeenCalled();
        expect(settled).toBe(false);

        write.resolve();

        await set;
        expect(settled).toBe(true);
      });
    });
  });

  describe("route cache keys", () => {
    const hash = "a".repeat(64);
    const scopedKey = `/route-cache/APP_PAGE/${hash}/$/isr`;

    it("Should use the scoped key on get", async () => {
      globalThis.nextVersion = "16.3.8";

      await cache.get(scopedKey, { kindHint: "app" });

      expect(incrementalCache.get).toHaveBeenCalledWith(scopedKey, "cache");
    });

    it("Should use the scoped key on set", async () => {
      globalThis.nextVersion = "16.3.8";

      await cache.set(`/route-cache/PAGES/${hash}/$/index`, {
        kind: "REDIRECT",
        props: {},
      });
      await awaitDetachedWrites();

      expect(incrementalCache.set).toHaveBeenCalledWith(
        `/route-cache/PAGES/${hash}/$/index`,
        { type: "redirect", props: {} },
        "cache",
      );
    });

    it("Should use the scoped key for a not found entry", async () => {
      globalThis.nextVersion = "16.3.8";

      await cache.set(`/route-cache/PAGES/${hash}/$/posts/1`, null as any);
      await awaitDetachedWrites();

      expect(incrementalCache.set).toHaveBeenCalledWith(
        `/route-cache/PAGES/${hash}/$/posts/1`,
        { type: "notFound" },
        "cache",
      );
    });
  });

  describe("revalidateTag", () => {
    beforeEach(() => {
      globalThis.openNextConfig.dangerous.disableTagCache = false;
      globalThis.openNextConfig.dangerous.disableIncrementalCache = false;
    });
    it("Should do nothing if disableIncrementalCache is true", async () => {
      globalThis.openNextConfig.dangerous.disableIncrementalCache = true;

      await cache.revalidateTag("tag");

      expect(tagCache.writeTags).not.toHaveBeenCalled();
    });

    it("Should do nothing if disableTagCache is true", async () => {
      globalThis.openNextConfig.dangerous.disableTagCache = true;

      await cache.revalidateTag("tag");

      expect(tagCache.writeTags).not.toHaveBeenCalled();
      // Reset the config
      globalThis.openNextConfig.dangerous.disableTagCache = false;
    });

    it("Should call tagCache.writeTags", async () => {
      tagCache.getByTag.mockResolvedValueOnce(["/path"]);
      await cache.revalidateTag("tag");

      expect(tagCache.getByTag).toHaveBeenCalledWith("tag");

      expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
      expect(tagCache.writeTags).toHaveBeenCalledWith([
        {
          path: "/path",
          tag: "tag",
          expire: Date.now(),
        },
      ]);
    });

    it("Should call invalidateCdnHandler.invalidatePaths", async () => {
      tagCache.getByTag.mockResolvedValueOnce(["/path"]);
      tagCache.getByPath.mockResolvedValueOnce([]);
      await cache.revalidateTag(`${SOFT_TAG_PREFIX}path`);

      expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
      expect(tagCache.writeTags).toHaveBeenCalledWith([
        {
          path: "/path",
          tag: `${SOFT_TAG_PREFIX}path`,
          expire: Date.now(),
        },
      ]);

      expect(invalidateCdnHandler.invalidatePaths).toHaveBeenCalled();
    });

    it("Should prefer tag invalidation in original mode", async () => {
      const invalidateTags = vi.fn();
      invalidateCdnHandler.invalidateTags = invalidateTags;
      tagCache.getByTag
        .mockResolvedValueOnce(["/path1"])
        .mockResolvedValueOnce(["/path2"]);

      await cache.revalidateTag(["tag1", "tag2"]);

      expect(tagCache.writeTags).toHaveBeenCalledTimes(2);
      expect(invalidateTags).toHaveBeenCalledOnce();
      expect(invalidateTags).toHaveBeenCalledWith(["tag1", "tag2"]);
      expect(invalidateCdnHandler.invalidatePaths).not.toHaveBeenCalled();
      expect(tagCache.writeTags.mock.invocationCallOrder[1]).toBeLessThan(
        invalidateTags.mock.invocationCallOrder[0] as number,
      );
    });

    it("Should invalidate the pathname of scoped cache keys", async () => {
      const hash = "a".repeat(64);
      tagCache.getByTag.mockResolvedValueOnce([
        `route-cache/APP_PAGE/${hash}/$/isr`,
      ]);
      tagCache.getByPath.mockResolvedValueOnce([]);
      await cache.revalidateTag(`${SOFT_TAG_PREFIX}/isr`);

      expect(invalidateCdnHandler.invalidatePaths).toHaveBeenCalledWith([
        {
          initialPath: "/isr",
          rawPath: "/isr",
          resolvedRoutes: [{ type: "app", route: "/isr" }],
        },
      ]);
    });

    it("Should not call invalidateCdnHandler.invalidatePaths for fetch cache key ", async () => {
      tagCache.getByTag.mockResolvedValueOnce(["123456"]);
      await cache.revalidateTag("tag");

      expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
      expect(tagCache.writeTags).toHaveBeenCalledWith([
        {
          path: "123456",
          tag: "tag",
          expire: Date.now(),
        },
      ]);

      expect(invalidateCdnHandler.invalidatePaths).not.toHaveBeenCalled();
    });

    it("Should only call writeTags for nextMode", async () => {
      tagCache.mode = "nextMode";
      await cache.revalidateTag(["tag1", "tag2"]);

      expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
      expect(tagCache.writeTags).toHaveBeenCalledWith([
        {
          tag: "tag1",
          expire: Date.now(),
        },
        {
          tag: "tag2",
          expire: Date.now(),
        },
      ]);
      expect(invalidateCdnHandler.invalidatePaths).not.toHaveBeenCalled();
    });

    it("Should invalidate tags without resolving paths for nextMode", async () => {
      const invalidateTags = vi.fn();
      invalidateCdnHandler.invalidateTags = invalidateTags;
      tagCache.mode = "nextMode";
      tagCache.getPathsByTags = vi.fn();

      await cache.revalidateTag(["tag1", "tag2"]);

      expect(tagCache.getPathsByTags).not.toHaveBeenCalled();
      expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
      expect(invalidateTags).toHaveBeenCalledOnce();
      expect(invalidateTags).toHaveBeenCalledWith(["tag1", "tag2"]);
      expect(invalidateCdnHandler.invalidatePaths).not.toHaveBeenCalled();
      expect(tagCache.writeTags.mock.invocationCallOrder[0]).toBeLessThan(
        invalidateTags.mock.invocationCallOrder[0] as number,
      );
    });

    it.each(["original", "nextMode"] as const)(
      "Should call invalidateTags with the handler as `this` in %s",
      async (mode) => {
        class TagInvalidationHandler {
          name = "tag-handler";
          invalidatedTags: string[] = [];
          invalidatePaths = vi.fn();
          async invalidateTags(tags: string[]) {
            this.invalidatedTags.push(...tags);
          }
        }
        const handler = new TagInvalidationHandler();
        globalThis.cdnInvalidationHandler = handler;
        tagCache.mode = mode;
        if (mode === "original") {
          tagCache.getByTag.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
        }

        try {
          await cache.revalidateTag(["tag1", "tag2"]);
        } finally {
          globalThis.cdnInvalidationHandler = invalidateCdnHandler;
        }

        expect(handler.invalidatedTags).toEqual(["tag1", "tag2"]);
        expect(handler.invalidatePaths).not.toHaveBeenCalled();
      },
    );

    it("Should not call writeTags when the tag list is empty for nextMode", async () => {
      const invalidateTags = vi.fn();
      invalidateCdnHandler.invalidateTags = invalidateTags;
      tagCache.mode = "nextMode";
      await cache.revalidateTag([]);

      expect(tagCache.writeTags).not.toHaveBeenCalled();
      expect(invalidateCdnHandler.invalidatePaths).not.toHaveBeenCalled();
      expect(invalidateTags).not.toHaveBeenCalled();
    });

    it("Should invalidate the pathname of scoped cache keys for nextMode", async () => {
      const hash = "a".repeat(64);
      tagCache.mode = "nextMode";
      tagCache.getPathsByTags = vi
        .fn()
        .mockResolvedValueOnce([`/route-cache/PAGES/${hash}/$/en/isr`]);
      await cache.revalidateTag("tag");

      expect(invalidateCdnHandler.invalidatePaths).toHaveBeenCalledWith([
        {
          initialPath: "/en/isr",
          rawPath: "/en/isr",
          resolvedRoutes: [{ type: "app", route: "/en/isr" }],
        },
      ]);
    });

    it("Should call writeTags and invalidateCdnHandler.invalidatePaths for nextMode that supports getPathsByTags", async () => {
      tagCache.mode = "nextMode";
      tagCache.getPathsByTags = vi.fn().mockResolvedValueOnce(["/path"]);
      await cache.revalidateTag("tag");

      expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
      expect(tagCache.writeTags).toHaveBeenCalledWith([
        {
          tag: "tag",
          expire: Date.now(),
        },
      ]);
      expect(invalidateCdnHandler.invalidatePaths).toHaveBeenCalledWith([
        {
          initialPath: "/path",
          rawPath: "/path",
          resolvedRoutes: [
            {
              type: "app",
              route: "/path",
            },
          ],
        },
      ]);
    });

    describe("durations parameter", () => {
      it("Should set stale and expiry when durations.expire is provided - original mode", async () => {
        tagCache.getByTag.mockResolvedValueOnce(["/path"]);
        tagCache.getByPath.mockResolvedValueOnce([]);
        const now = Date.now();

        await cache.revalidateTag("tag", { expire: 60 });

        expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
        expect(tagCache.writeTags).toHaveBeenCalledWith([
          {
            path: "/path",
            tag: "tag",
            stale: now,
            expire: now + 60 * 1000,
          },
        ]);
      });

      it("Should set stale and expiry when durations.expire is provided - nextMode", async () => {
        tagCache.mode = "nextMode";
        const now = Date.now();

        await cache.revalidateTag("tag", { expire: 60 });

        expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
        expect(tagCache.writeTags).toHaveBeenCalledWith([
          {
            tag: "tag",
            stale: now,
            expire: now + 60 * 1000,
          },
        ]);
      });

      it("Should set stale without expiry when durations.expire is undefined", async () => {
        tagCache.mode = "nextMode";
        const now = Date.now();

        await cache.revalidateTag("tag", { expire: undefined });

        expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
        expect(tagCache.writeTags).toHaveBeenCalledWith([
          {
            tag: "tag",
            stale: now,
            expire: undefined,
          },
        ]);
      });

      it("Should handle multiple tags with durations - original mode", async () => {
        tagCache.getByTag
          .mockResolvedValueOnce(["/path1"])
          .mockResolvedValueOnce(["/path2"]);
        const now = Date.now();

        await cache.revalidateTag(["tag1", "tag2"], { expire: 30 });

        expect(tagCache.writeTags).toHaveBeenCalledTimes(2);
        expect(tagCache.writeTags).toHaveBeenNthCalledWith(1, [
          {
            path: "/path1",
            tag: "tag1",
            stale: now,
            expire: now + 30 * 1000,
          },
        ]);
        expect(tagCache.writeTags).toHaveBeenNthCalledWith(2, [
          {
            path: "/path2",
            tag: "tag2",
            stale: now,
            expire: now + 30 * 1000,
          },
        ]);
      });

      it("Should handle multiple tags with durations - nextMode", async () => {
        tagCache.mode = "nextMode";
        const now = Date.now();

        await cache.revalidateTag(["tag1", "tag2"], { expire: 30 });

        expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
        expect(tagCache.writeTags).toHaveBeenCalledWith([
          {
            tag: "tag1",
            stale: now,
            expire: now + 30 * 1000,
          },
          {
            tag: "tag2",
            stale: now,
            expire: now + 30 * 1000,
          },
        ]);
      });

      it("Should set expiry with durations for soft tags - original mode", async () => {
        // Test soft tag without hard tags (simpler case)
        tagCache.getByTag.mockResolvedValueOnce(["/path"]);
        tagCache.getByPath.mockResolvedValueOnce([]); // No hard tags
        const now = Date.now();

        await cache.revalidateTag(`${SOFT_TAG_PREFIX}path`, { expire: 60 });

        expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
        expect(tagCache.writeTags).toHaveBeenCalledWith([
          {
            path: "/path",
            tag: `${SOFT_TAG_PREFIX}path`,
            stale: now,
            expire: now + 60 * 1000,
          },
        ]);
      });

      it("Should handle immediate expiration (expire: 0) - original mode", async () => {
        tagCache.getByTag.mockResolvedValueOnce(["/test-path"]);
        const now = Date.now();

        await cache.revalidateTag("testtag", { expire: 0 });

        expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
        expect(tagCache.writeTags).toHaveBeenCalledWith([
          {
            path: "/test-path",
            tag: "testtag",
            stale: now,
            expire: now,
          },
        ]);
      });

      it("Should handle immediate expiration (expire: 0) - nextMode", async () => {
        tagCache.mode = "nextMode";
        const now = Date.now();

        await cache.revalidateTag("tag", { expire: 0 });

        expect(tagCache.writeTags).toHaveBeenCalledTimes(1);
        expect(tagCache.writeTags).toHaveBeenCalledWith([
          {
            tag: "tag",
            stale: now,
            expire: now,
          },
        ]);
      });
    });
  });

  describe("shouldBypassTagCache", () => {
    describe("fetch cache", () => {
      it("Should bypass tag cache validation when shouldBypassTagCache is true", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            kind: "FETCH",
            data: {
              headers: {},
              body: "{}",
              url: "https://example.com",
              status: 200,
            },
          },
          lastModified: Date.now(),
          shouldBypassTagCache: true,
        });

        const result = await cache.get("key", {
          kind: "FETCH",
          tags: ["tag1"],
        });

        expect(getFetchCacheSpy).toHaveBeenCalled();
        expect(tagCache.getLastModified).not.toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).not.toHaveBeenCalled();
        expect(result).not.toBeNull();
        expect(result?.value).toEqual({
          kind: "FETCH",
          data: {
            headers: {},
            body: "{}",
            url: "https://example.com",
            status: 200,
          },
        });
      });

      it("Should not bypass tag cache validation when shouldBypassTagCache is false", async () => {
        tagCache.mode = "nextMode";
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            kind: "FETCH",
            data: {
              headers: {},
              body: "{}",
              url: "https://example.com",
              status: 200,
            },
          },
          lastModified: Date.now(),
          shouldBypassTagCache: false,
        });

        const result = await cache.get("key", {
          kind: "FETCH",
          tags: ["tag1"],
        });

        expect(getFetchCacheSpy).toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).toHaveBeenCalled();
        expect(result).not.toBeNull();
      });

      it("Should not bypass tag cache validation when shouldBypassTagCache is undefined", async () => {
        tagCache.mode = "nextMode";
        tagCache.hasBeenRevalidated.mockResolvedValueOnce(false);
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            kind: "FETCH",
            data: {
              headers: {},
              body: "{}",
              url: "https://example.com",
              status: 200,
            },
          },
          lastModified: Date.now(),
          // shouldBypassTagCache not set
        });

        const result = await cache.get("key", {
          kind: "FETCH",
          tags: ["tag1"],
        });

        expect(getFetchCacheSpy).toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).toHaveBeenCalled();
        expect(result).not.toBeNull();
      });

      it("Should bypass path validation when shouldBypassTagCache is true for soft tags", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            kind: "FETCH",
            data: {
              headers: {},
              body: "{}",
              url: "https://example.com",
              status: 200,
            },
          },
          lastModified: Date.now(),
          shouldBypassTagCache: true,
        });

        const result = await cache.get("key", {
          kind: "FETCH",
          softTags: [`${SOFT_TAG_PREFIX}path`],
        });

        expect(getFetchCacheSpy).toHaveBeenCalled();
        expect(tagCache.getLastModified).not.toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).not.toHaveBeenCalled();
        expect(result).not.toBeNull();
      });
    });

    describe("incremental cache", () => {
      it("Should bypass tag cache validation when shouldBypassTagCache is true", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "route",
            body: "{}",
          },
          lastModified: Date.now(),
          shouldBypassTagCache: true,
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(tagCache.getLastModified).not.toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).not.toHaveBeenCalled();
        expect(result).not.toBeNull();
        expect(result?.value?.kind).toEqual("ROUTE");
      });

      it("Should not bypass tag cache validation when shouldBypassTagCache is false", async () => {
        tagCache.mode = "nextMode";
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "route",
            body: "{}",
            meta: { headers: { "x-next-cache-tags": "tag" } },
          },
          lastModified: Date.now(),
          shouldBypassTagCache: false,
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).toHaveBeenCalled();
        expect(result).not.toBeNull();
      });

      it("Should return null when tag cache indicates revalidation and shouldBypassTagCache is false", async () => {
        tagCache.mode = "nextMode";
        tagCache.hasBeenRevalidated.mockResolvedValueOnce(true);
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "route",
            body: "{}",
            meta: { headers: { "x-next-cache-tags": "tag" } },
          },
          lastModified: Date.now(),
          shouldBypassTagCache: false,
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).toHaveBeenCalled();
        expect(result).toBeNull();
      });

      it("Should return value when tag cache indicates revalidation but shouldBypassTagCache is true", async () => {
        incrementalCache.get.mockResolvedValueOnce({
          value: {
            type: "route",
            body: "{}",
          },
          lastModified: Date.now(),
          shouldBypassTagCache: true,
        });

        const result = await cache.get("key", { kindHint: "app" });

        expect(getIncrementalCache).toHaveBeenCalled();
        expect(tagCache.getLastModified).not.toHaveBeenCalled();
        expect(tagCache.hasBeenRevalidated).not.toHaveBeenCalled();
        expect(result).not.toBeNull();
        expect(result?.value?.kind).toEqual("ROUTE");
      });
    });
  });
  describe("fallback shell revalidation", () => {
    const shell = {
      kind: "APP_PAGE" as const,
      html: "<html></html>",
      rscData: Buffer.from("rsc"),
      status: 200,
      headers: {},
      postponed: "postponed",
    };

    function mockStore(fields: Record<string, unknown> = {}) {
      const store: Record<string, any> = {
        pendingPromiseRunner: {
          withResolvers: vi.fn().mockReturnValue({ resolve: vi.fn() }),
          add: vi.fn(),
        },
        writtenTags: new Set(),
        requestCache: new RequestCache(),
        ...fields,
      };
      (globalThis.__openNextAls.getStore as Mock).mockReturnValue(store);
      return store;
    }

    it("Should record the key of the fallback shell read by the request", async () => {
      const store = mockStore();
      incrementalCache.get.mockResolvedValueOnce(null);

      await cache.get("/x/a", { kind: "APP_PAGE", isFallback: false } as any);
      expect(store.fallbackShellKey).toBeUndefined();

      await cache.get("/x/[id]", { kind: "APP_PAGE", isFallback: true } as any);
      expect(store.fallbackShellKey).toBe("/x/[id]");
    });

    it("Should report a miss for every page lookup", async () => {
      mockStore({ isFallbackShellRevalidation: true });

      expect(
        await cache.get("/x/a", { kind: "APP_PAGE", isFallback: false } as any),
      ).toBeNull();
      expect(
        await cache.get("/x/[id]", {
          kind: "APP_PAGE",
          isFallback: true,
        } as any),
      ).toBeNull();
      expect(incrementalCache.get).not.toHaveBeenCalled();
    });

    it("Should still read the fetch cache", async () => {
      mockStore({ isFallbackShellRevalidation: true });
      incrementalCache.get.mockResolvedValueOnce({
        value: { kind: "FETCH", data: {} },
        lastModified: Date.now(),
      });

      await cache.get("fetch-key", { kind: "FETCH" });

      expect(incrementalCache.get).toHaveBeenCalledWith("fetch-key", "fetch");
    });

    it("Should await the write of the shell and record that it is stored", async () => {
      const store = mockStore({ isFallbackShellRevalidation: true });

      await cache.set("/x/[id]", shell, {
        isFallback: true,
        cacheControl: { revalidate: 60, expire: 3600 },
      } as any);

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "/x/[id]",
        expect.objectContaining({ type: "app", html: "<html></html>" }),
        "cache",
      );
      expect(store.isFallbackShellStored).toBe(true);
    });

    it("Should record that the shell is not stored when the write fails", async () => {
      const store = mockStore({ isFallbackShellRevalidation: true });
      incrementalCache.set.mockRejectedValueOnce(new Error("Error"));

      await cache.set("/x/[id]", shell, { isFallback: true } as any);

      expect(store.isFallbackShellStored).toBe(false);
    });

    // i.e. the upgrade of the requested path scheduled with `partialPrefetching`
    it("Should skip the write of the requested path", async () => {
      const store = mockStore({ isFallbackShellRevalidation: true });

      await cache.set("/x/a", shell, { isFallback: false } as any);

      expect(incrementalCache.set).not.toHaveBeenCalled();
      expect(store.isFallbackShellStored).toBeUndefined();
    });

    it("Should still write the fetch cache", async () => {
      mockStore({ isFallbackShellRevalidation: true });

      await cache.set("fetch-key", {
        kind: "FETCH",
        data: {
          headers: {},
          body: "{}",
          url: "https://example.com",
          status: 200,
          tags: [],
        },
        revalidate: 60,
      });

      expect(incrementalCache.set).toHaveBeenCalledWith(
        "fetch-key",
        expect.anything(),
        "fetch",
      );
    });
  });
});
