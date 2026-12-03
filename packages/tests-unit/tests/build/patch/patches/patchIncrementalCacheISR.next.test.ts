/**
 * Runs the patch against the real files of the Next.js version installed in the examples.
 *
 * The other tests use frozen snippets, they keep passing when Next changes its code and
 * the rule silently stops matching. The e2e workflow runs this test after installing the
 * latest version of Next in the examples.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import {
  applyRule,
  parseCode,
  patchCode,
} from "@opennextjs/aws/build/patch/astCodePatcher.js";
import { isVersionInRange } from "@opennextjs/aws/build/patch/codePatcher.js";
import {
  incrementalCacheRule,
  patchIncrementalCacheForISR,
} from "@opennextjs/aws/build/patch/patches/patchFetchCacheISR.js";
import { describe, expect, it } from "vitest";
import { getInstalledNextPackages } from "./util.js";

const patch = patchIncrementalCacheForISR.patches[0];

describe.each(
  getInstalledNextPackages().filter(({ version }) =>
    isVersionInRange(version, patch.versions),
  ),
)("patchIncrementalCacheForISR on next@$version", (next) => {
  const runtimeDir = path.join(next.dir, "dist/compiled/next-server");
  // Discover files independently of the patch filters. A broken filter must
  // fail, not silently remove a runtime from this suite.
  const files = [
    path.join(next.dir, "dist/server/lib/incremental-cache/index.js"),
    ...readdirSync(runtimeDir)
      .filter((name) => /\.runtime\.prod\.js$/.test(name))
      .map((name) => path.join(runtimeDir, name)),
  ];

  it.each(files)("should patch %s exactly once", (filePath) => {
    const code = readFileSync(filePath, "utf8");
    expect(filePath).toMatch(patch.pathFilter);
    expect(patch.contentFilter?.test(code), filePath).toBe(true);
    expect(
      applyRule(incrementalCacheRule, parseCode(code)).matches,
    ).toHaveLength(1);
    // The patched code must not match again.
    expect(
      applyRule(
        incrementalCacheRule,
        parseCode(patchCode(code, incrementalCacheRule)),
      ).matches,
    ).toHaveLength(0);
  });
});
