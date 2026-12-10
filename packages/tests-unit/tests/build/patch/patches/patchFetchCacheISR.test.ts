import { patchCode } from "@opennextjs/aws/build/patch/astCodePatcher.js";
import {
  fetchRule,
  incrementalCacheRule,
  patchIncrementalCacheForISR,
  patchUnstableCacheForISR,
  patchUseCacheForISR,
  unstable_cacheRule,
  useCacheRule,
} from "@opennextjs/aws/build/patch/patches/patchFetchCacheISR.js";
import { describe } from "vitest";

const unstable_cacheCode = `
if (// when we are nested inside of other unstable_cache's
                // we should bypass cache similar to fetches
                !isNestedUnstableCache && workStore.fetchCache !== 'force-no-store' && !workStore.isOnDemandRevalidate && !incrementalCache.isOnDemandRevalidate && !workStore.isDraftMode) {
                    // We attempt to get the current cache entry from the incremental cache.
                    const cacheEntry = await incrementalCache.get(cacheKey, {
                        kind: _responsecache.IncrementalCacheKind.FETCH,
                        revalidate: options.revalidate,
                        tags,
                        softTags: implicitTags,
                        fetchIdx,
                        fetchUrl
                    });
}
else {
                noStoreFetchIdx += 1;
                // We are in Pages Router or were called outside of a render. We don't have a store
                // so we just call the callback directly when it needs to run.
                // If the entry is fresh we return it. If the entry is stale we return it but revalidate the entry in
                // the background. If the entry is missing or invalid we generate a new entry and return it.
                if (!incrementalCache.isOnDemandRevalidate) {
                    // We aren't doing an on demand revalidation so we check use the cache if valid
                    const implicitTags = !workUnitStore || workUnitStore.type === 'unstable-cache' ? [] : workUnitStore.implicitTags;
                    const cacheEntry = await incrementalCache.get(cacheKey, {
                        kind: _responsecache.IncrementalCacheKind.FETCH,
                        revalidate: options.revalidate,
                        tags,
                        fetchIdx,
                        fetchUrl,
                        softTags: implicitTags
                    });
}
`;

const patchFetchCacheCodeUnMinified = `
const entry = workStore.isOnDemandRevalidate ? null : await incrementalCache.get(cacheKey, {
                        kind: _responsecache.IncrementalCacheKind.FETCH,
                        revalidate: finalRevalidate,
                        fetchUrl,
                        fetchIdx,
                        tags,
                        softTags: implicitTags
                    });
`;

const patchFetchCacheCodeMinifiedNext15 = `
let t=P.isOnDemandRevalidate?null:await V.get(n,{kind:l.IncrementalCacheKind.FETCH,revalidate:_,fetchUrl:y,fetchIdx:X,tags:N,softTags:C});
`;

const patchUseCacheUnminified = `
function shouldForceRevalidate(workStore, workUnitStore) {
    if (workStore.isOnDemandRevalidate || workStore.isDraftMode) {
        return true;
    }
    if (workStore.dev && workUnitStore) {
        if (workUnitStore.type === 'request') {
            return workUnitStore.headers.get('cache-control') === 'no-cache';
        }
        if (workUnitStore.type === 'cache') {
            return workUnitStore.forceRevalidate;
        }
    }
    return false;
}`;
const patchUseCacheMinified = `
function D(e,t){if(e.isOnDemandRevalidate||e.isDraftMode)return!0;if(e.dev&&t){if("request"===t.type)return"no-cache"===t.headers.get("cache-control");if("cache"===t.type)return t.forceRevalidate}return!1}`;
// Next >= 16.2 production build (webpack and Turbopack), where the dev-only branch is removed
const patchUseCacheMinifiedNext16 = `
function ak(a,b){return!!a.isOnDemandRevalidate||!!a.isDraftMode}`;

describe("patchUnstableCacheForISR", () => {
  test.each([
    // webpack
    ".next/server/app/isr/page.js",
    ".next/server/chunks/425.js",
    // Turbopack
    ".next/server/chunks/ssr/[root-of-the-server]__1apc6gnybv-73._.js",
    // Next.js runtime
    "node_modules/next/dist/server/web/spec-extension/unstable-cache.js",
  ])("applies to %s", (filePath) => {
    expect(filePath).toMatch(patchUnstableCacheForISR.patches[0].pathFilter);
  });

  test("on unminified code", async () => {
    expect(
      patchCode(unstable_cacheCode, unstable_cacheRule),
    ).toMatchInlineSnapshot(`
"if (// when we are nested inside of other unstable_cache's
                // we should bypass cache similar to fetches
                !isNestedUnstableCache && workStore.fetchCache !== 'force-no-store' && !(workStore.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation) && !(incrementalCache.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation) && !workStore.isDraftMode) {
                    // We attempt to get the current cache entry from the incremental cache.
                    const cacheEntry = await incrementalCache.get(cacheKey, {
                        kind: _responsecache.IncrementalCacheKind.FETCH,
                        revalidate: options.revalidate,
                        tags,
                        softTags: implicitTags,
                        fetchIdx,
                        fetchUrl
                    });
}
else {
                noStoreFetchIdx += 1;
                // We are in Pages Router or were called outside of a render. We don't have a store
                // so we just call the callback directly when it needs to run.
                // If the entry is fresh we return it. If the entry is stale we return it but revalidate the entry in
                // the background. If the entry is missing or invalid we generate a new entry and return it.
                if (!(incrementalCache.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation)) {
                    // We aren't doing an on demand revalidation so we check use the cache if valid
                    const implicitTags = !workUnitStore || workUnitStore.type === 'unstable-cache' ? [] : workUnitStore.implicitTags;
                    const cacheEntry = await incrementalCache.get(cacheKey, {
                        kind: _responsecache.IncrementalCacheKind.FETCH,
                        revalidate: options.revalidate,
                        tags,
                        fetchIdx,
                        fetchUrl,
                        softTags: implicitTags
                    });
}
"
`);
  });
});

describe("patchFetchCacheISR", () => {
  describe("Next 15", () => {
    test("on unminified code", async () => {
      expect(
        patchCode(patchFetchCacheCodeUnMinified, fetchRule),
      ).toMatchInlineSnapshot(`
"const entry = (workStore.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation) ? null : await incrementalCache.get(cacheKey, {
                        kind: _responsecache.IncrementalCacheKind.FETCH,
                        revalidate: finalRevalidate,
                        fetchUrl,
                        fetchIdx,
                        tags,
                        softTags: implicitTags
                    });
"
  `);
    });

    test("on minified code", async () => {
      expect(
        patchCode(patchFetchCacheCodeMinifiedNext15, fetchRule),
      ).toMatchInlineSnapshot(`
"let t=(P.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation)?null:await V.get(n,{kind:l.IncrementalCacheKind.FETCH,revalidate:_,fetchUrl:y,fetchIdx:X,tags:N,softTags:C});
"
`);
    });
  });
  //TODO: Add test for Next 14.2.24
});

describe("patchIncrementalCacheForISR", () => {
  test.each([
    "node_modules/next/dist/server/lib/incremental-cache/index.js",
    "node_modules/next/dist/compiled/next-server/app-page-turbo.runtime.prod.js",
  ])("applies to %s", (filePath) => {
    expect(filePath).toMatch(patchIncrementalCacheForISR.patches[0].pathFilter);
  });

  test("on unminified code", () => {
    expect(
      patchCode(
        "const isOnDemandRevalidate = this.isOnDemandRevalidate || (workStore == null ? void 0 : workStore.isOnDemandRevalidate);",
        incrementalCacheRule,
      ),
    ).toMatchInlineSnapshot(
      `"const isOnDemandRevalidate = (this.isOnDemandRevalidate || (workStore == null ? void 0 : workStore.isOnDemandRevalidate)) && !globalThis.__openNextAls?.getStore()?.isISRRevalidation;"`,
    );
  });

  test("on minified code", () => {
    expect(
      patchCode(
        "let r=C.workAsyncStorage.getStore(),n=this.isOnDemandRevalidate||(null==r?void 0:r.isOnDemandRevalidate),a=e5.workUnitAsyncStorage.getStore();",
        incrementalCacheRule,
      ),
    ).toMatchInlineSnapshot(
      `"let r=C.workAsyncStorage.getStore(),n=(this.isOnDemandRevalidate || (null==r?void 0:r.isOnDemandRevalidate)) && !globalThis.__openNextAls?.getStore()?.isISRRevalidation,a=e5.workUnitAsyncStorage.getStore();"`,
    );
  });
});

describe("patchUseCache", () => {
  test.each([
    // webpack
    ".next/server/app/isr/page.js",
    ".next/server/chunks/365.js",
    // Turbopack
    ".next/server/chunks/ssr/[root-of-the-server]__0awpyw754ym2l._.js",
    // Next.js runtime
    "node_modules/next/dist/server/use-cache/use-cache-wrapper.js",
  ])("applies to %s", (filePath) => {
    expect(filePath).toMatch(patchUseCacheForISR.patches[0].pathFilter);
  });

  test("on unminified code", async () => {
    expect(
      patchCode(patchUseCacheUnminified, useCacheRule),
    ).toMatchInlineSnapshot(`
"function shouldForceRevalidate(workStore, workUnitStore) {
    if ((workStore.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation) || workStore.isDraftMode) {
        return true;
    }
    if (workStore.dev && workUnitStore) {
        if (workUnitStore.type === 'request') {
            return workUnitStore.headers.get('cache-control') === 'no-cache';
        }
        if (workUnitStore.type === 'cache') {
            return workUnitStore.forceRevalidate;
        }
    }
    return false;
}"`);
  });
  test("on minified code", async () => {
    expect(
      patchCode(patchUseCacheMinified, useCacheRule),
    ).toMatchInlineSnapshot(`
"function D(e,t){if((e.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation)||e.isDraftMode)return!0;if(e.dev&&t){if("request"===t.type)return"no-cache"===t.headers.get("cache-control");if("cache"===t.type)return t.forceRevalidate}return!1}"
`);
  });
  test("on minified Next >= 16.2 code", async () => {
    expect(
      patchCode(patchUseCacheMinifiedNext16, useCacheRule),
    ).toMatchInlineSnapshot(
      `"function ak(a,b){return!!(a.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation)||!!a.isDraftMode}"`,
    );
  });
});
