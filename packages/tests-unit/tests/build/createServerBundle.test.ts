import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { copyTracedFiles } from "@opennextjs/aws/build/copyTracedFiles.js";
import { createServerBundle } from "@opennextjs/aws/build/createServerBundle.js";
import type { BuildOptions } from "@opennextjs/aws/build/helper.js";
import { vi } from "vitest";

vi.mock("@opennextjs/aws/build/copyTracedFiles.js", () => ({
  copyTracedFiles: vi.fn(async () => ({ tracedFiles: [], manifests: {} })),
}));
vi.mock("@opennextjs/aws/build/patch/codePatcher.js", () => ({
  applyCodePatches: vi.fn(),
}));
vi.mock("@opennextjs/aws/build/helper.js", async (importOriginal) => {
  const helper =
    await importOriginal<typeof import("@opennextjs/aws/build/helper.js")>();
  return {
    ...helper,
    esbuildAsync: vi.fn(),
    // `relativePath` has `\` separators on Windows
    traverseFiles: ((root, conditionFn, callbackFn) =>
      helper.traverseFiles(
        root,
        conditionFn,
        ({ absolutePath, relativePath }) =>
          callbackFn({
            absolutePath,
            relativePath: relativePath.replaceAll("/", "\\"),
          }),
      )) satisfies typeof helper.traverseFiles,
  };
});

describe("createServerBundle", () => {
  let appPath: string;

  beforeEach(() => {
    appPath = mkdtempSync(path.join(os.tmpdir(), "create-server-bundle-"));
    for (const file of [
      ".build/cache.cjs",
      ".build/composable-cache.cjs",
      ".build/open-next.config.mjs",
      ".next/server/webpack-runtime.js",
      ".next/standalone/.next/server/app/page.js",
      ".next/standalone/.next/server/app/blog/[slug]/page.js",
      ".next/standalone/.next/server/pages/api/hello.js",
      ".next/standalone/.next/server/pages/docs/index.js",
    ]) {
      const filePath = path.join(appPath, file);
      mkdirSync(path.dirname(filePath), { recursive: true });
      writeFileSync(filePath, "");
    }
  });

  afterEach(() => {
    rmSync(appPath, { recursive: true, force: true });
  });

  it("should not add the routes of split functions to the default function on Windows", async () => {
    await createServerBundle({
      appPath,
      appBuildOutputPath: appPath,
      monorepoRoot: appPath,
      buildDir: path.join(appPath, ".build"),
      outputDir: path.join(appPath, ".open-next"),
      openNextDistDir: appPath,
      nextVersion: "16.2.0",
      config: {
        default: {},
        functions: {
          split: {
            routes: ["app/blog/[slug]/page", "pages/api/hello"],
            patterns: ["/blog/*", "/api/hello"],
          },
        },
        middleware: { external: true },
      },
    } as unknown as BuildOptions);

    expect(vi.mocked(copyTracedFiles).mock.lastCall?.[0].routes).toEqual([
      "app/page",
      "pages/docs/index",
    ]);
  });
});
