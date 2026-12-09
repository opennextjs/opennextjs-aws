import { getCrossPlatformPathRegex } from "utils/regex.js";
import { createPatchCode } from "../astCodePatcher.js";
import type { CodePatcher } from "../codePatcher.js";

// Matches the check that decides whether a cached entry can be served as is in `ResponseCache.get`:
//   if (entry && !context.isOnDemandRevalidate) { ...; if (!entry.isStale || context.isPrefetch) return ... }
// which is minified in the compiled runtimes as:
//   if ((a = ...) && !r.isOnDemandRevalidate && (n(a), i = !0, !a.isStale || r.isPrefetch)) return a;
//
// The entry is always served as is: OpenNext revalidates stale entries through its queue, see
// `revalidateIfRequired`. Whether the entry is stale is recorded in the request store because
// Next.js does not report it in `x-nextjs-cache` for a response with a postponed part.
// The check is not reached for an on-demand revalidation nor, from Next 16.3, for an expired entry
// (`isStale === -1`): Next.js renders the page and nothing is recorded. Before 16.3, an expired
// entry is served stale and recorded as stale.
// Nothing is recorded for a fallback shell (`isFallback`): it is not the entry of the requested path.
export const rule = `
rule:
  kind: binary_expression
  # The names are mangled in the minified runtimes
  pattern: "!$ENTRY.isStale || $CONTEXT.isPrefetch"
  all:
    # It has to be the whole check, not a part of a bigger expression
    - not:
        inside:
          kind: binary_expression
    # It has to be guarded by the on-demand revalidation check
    - inside:
        kind: if_statement
        stopBy: end
        has:
          field: condition
          stopBy: end
          any:
            # Next 15.5+ and its minified runtime copies use the same context object
            - pattern: "!$CONTEXT.isOnDemandRevalidate"
            # Earlier unminified versions keep this flag in a local
            - pattern: "!isOnDemandRevalidate"
fix:
  '($CONTEXT.isFallback || ((globalThis.__openNextAls?.getStore() ?? {}).isStale = !!$ENTRY.isStale), true)'`;

export const patchBackgroundRevalidation = {
  name: "patchBackgroundRevalidation",
  patches: [
    {
      // TODO: test for earlier versions of Next
      versions: ">=14.1.0",
      // Since Next 15.5 route modules use their own `ResponseCache`, which is inlined (and minified)
      // in `next/dist/compiled/next-server/*.runtime.prod.js`
      pathFilter: getCrossPlatformPathRegex(
        String.raw`(server/response-cache/index\.js|\.runtime\.prod\.js)$`,
        { escape: false },
      ),
      contentFilter: /\.isStale\s*\|\|\s*[\w$]+\.isPrefetch/,
      patchCode: createPatchCode(rule),
    },
  ],
} satisfies CodePatcher;
