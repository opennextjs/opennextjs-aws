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
import {
  createRule,
  forwardOnceRule,
  getForwardedPathExpression,
  patchForwardedActionPath,
} from "@opennextjs/aws/build/patch/patches/patchForwardedActionPath.js";
import { describe, expect, it } from "vitest";
import { getInstalledNextPackages } from "./util.js";

// The rule of an app with a dynamic route
const paths = { "/items/[id]": "/items/_forwarded-action" };
const rule = createRule(paths);

describe.each(getInstalledNextPackages())(
  "patchForwardedActionPath on next@$version",
  (next) => {
    const runtimeDir = path.join(next.dir, "dist/compiled/next-server");
    // Discover files independently of the patch filters. A broken filter must
    // fail, not silently remove a runtime from this suite.
    const files = readdirSync(runtimeDir)
      .filter((name) => /^app-page(?:-[\w-]+)?\.runtime\.prod\.js$/.test(name))
      .map((name) => path.join(runtimeDir, name));

    it("discovers both bundlers' page runtimes", () => {
      expect(files.map((file) => path.basename(file))).toEqual(
        expect.arrayContaining([
          "app-page.runtime.prod.js",
          "app-page-turbo.runtime.prod.js",
        ]),
      );
    });

    it.each(files)("should patch %s exactly once", (filePath) => {
      const code = readFileSync(filePath, "utf8");
      const patch = patchForwardedActionPath.patches[0];
      expect(filePath).toMatch(patch.pathFilter);
      expect(patch.contentFilter?.test(code), filePath).toBe(true);
      const { matches } = applyRule(rule, parseCode(code));
      expect(matches).toHaveLength(1);
      // Only the path is rewritten, the rest of the file is kept as it is.
      const [match] = matches;
      const pathname = match.getMatch("PATHNAME")?.text() ?? "";
      const patched = patchCode(code, rule);
      expect(patched).toBe(
        code.replace(match.text(), (url) =>
          url.replace(
            `\${${pathname}}\`)`,
            () => `\${${getForwardedPathExpression(pathname, paths)}}\`)`,
          ),
        ),
      );
      // The patched code must not match again.
      expect(applyRule(rule, parseCode(patched)).matches).toHaveLength(0);
    });

    it.each(files)(
      "should guard the forwarding of %s exactly once",
      (filePath) => {
        const code = readFileSync(filePath, "utf8");
        expect(filePath).toMatch(
          patchForwardedActionPath.patches[1].pathFilter,
        );
        expect(
          applyRule(forwardOnceRule, parseCode(code)).matches,
        ).toHaveLength(1);
        // The patched code must not match again.
        expect(
          applyRule(
            forwardOnceRule,
            parseCode(patchCode(code, forwardOnceRule)),
          ).matches,
        ).toHaveLength(0);
      },
    );
  },
);
