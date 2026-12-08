import { Lang } from "@ast-grep/napi";
import { getCrossPlatformPathRegex } from "utils/regex.js";
import { createPatchCode } from "../astCodePatcher.js";
import type { CodePatcher } from "../codePatcher.js";

export const fetchRule = `
rule:
  kind: member_expression
  pattern: $WORK_STORE.isOnDemandRevalidate
  inside:
    kind: ternary_expression
    all:
      - has: {kind: 'null'}
      - has:
          kind: await_expression
          has:
            kind: call_expression
            all:
              - has:
                  kind: member_expression
                  has:
                    kind: property_identifier
                    field: property
                    regex: get
              - has:
                  kind: arguments
                  has:
                    kind: object
                    has:
                      kind: pair
                      all:
                        - has:
                            kind: property_identifier
                            field: key
                            regex: softTags
    inside:
        kind: variable_declarator

fix:
  ($WORK_STORE.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation)
`;

export const unstable_cacheRule = `
rule:
  kind: member_expression
  pattern: $STORE_OR_CACHE.isOnDemandRevalidate
  inside:
    kind: if_statement
    stopBy: end
    has:
      kind: statement_block
      has:
        kind: variable_declarator
        has:
          kind: await_expression
          has:
            kind: call_expression
            all:
              - has:
                  kind: member_expression
                  has:
                    kind: property_identifier
                    field: property
                    regex: get
              - has:
                  kind: arguments
                  has:
                    kind: object
                    has:
                      kind: pair
                      all:
                        - has:
                            kind: property_identifier
                            field: key
                            regex: softTags
        stopBy: end
fix:
  ($STORE_OR_CACHE.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation)
`;

export const useCacheRule = `
rule:
  pattern: $STORE.isOnDemandRevalidate
  inside:
    any:
      - pattern: $STORE.isOnDemandRevalidate || $STORE.isDraftMode
      # Next.js >= 16.2 production builds
      - pattern: "!!$STORE.isOnDemandRevalidate || !!$STORE.isDraftMode"
    stopBy: end
fix:
  '($STORE.isOnDemandRevalidate && !globalThis.__openNextAls?.getStore()?.isISRRevalidation)'`;

// Next.js >= 16.5 checks for an on-demand revalidation in `IncrementalCache#get` for
// both `fetch` and `unstable_cache` instead of at their call sites.
export const incrementalCacheRule = `
rule:
  pattern: this.isOnDemandRevalidate || $WORK_STORE_CHECK
  inside:
    kind: variable_declarator
fix:
  '(this.isOnDemandRevalidate || $WORK_STORE_CHECK) && !globalThis.__openNextAls?.getStore()?.isISRRevalidation'`;

export const patchFetchCacheForISR: CodePatcher = {
  name: "patch-fetch-cache-for-isr",
  patches: [
    {
      versions: ">=14.0.0",
      pathFilter: getCrossPlatformPathRegex(
        String.raw`(server/chunks/.*\.js|.*\.runtime\..*\.js|patch-fetch\.js)$`,
        { escape: false },
      ),
      contentFilter: /\.isOnDemandRevalidate/,
      patchCode: createPatchCode(fetchRule, Lang.JavaScript),
    },
  ],
};

export const patchUnstableCacheForISR: CodePatcher = {
  name: "patch-unstable-cache-for-isr",
  patches: [
    {
      versions: ">=14.2.0",
      // webpack can bundle the code in the page (`server/app/**`) instead of a chunk
      pathFilter: getCrossPlatformPathRegex(
        String.raw`(server/(app|chunks)/.*\.js|.*\.runtime\..*\.js|spec-extension/unstable-cache\.js)$`,
        { escape: false },
      ),
      contentFilter: /\.isOnDemandRevalidate/,
      patchCode: createPatchCode(unstable_cacheRule, Lang.JavaScript),
    },
  ],
};

export const patchIncrementalCacheForISR: CodePatcher = {
  name: "patch-incremental-cache-for-isr",
  patches: [
    {
      versions: ">=16.5.0",
      pathFilter: getCrossPlatformPathRegex(
        String.raw`(\.runtime\..*\.js|incremental-cache/index\.js)$`,
        { escape: false },
      ),
      contentFilter: /this\.isOnDemandRevalidate\s*\|\|/,
      patchCode: createPatchCode(incrementalCacheRule, Lang.JavaScript),
    },
  ],
};

export const patchUseCacheForISR: CodePatcher = {
  name: "patch-use-cache-for-isr",
  patches: [
    {
      versions: ">=15.3.0",
      // webpack can bundle the code in the page (`server/app/**`) instead of a chunk
      pathFilter: getCrossPlatformPathRegex(
        String.raw`(server/(app|chunks)/.*\.js|\.runtime\..*\.js|use-cache/use-cache-wrapper\.js)$`,
        { escape: false },
      ),
      contentFilter: /\.isOnDemandRevalidate/,
      patchCode: createPatchCode(useCacheRule, Lang.JavaScript),
    },
  ],
};
