import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { openNextReplacementPlugin } from "@opennextjs/aws/plugins/replacement.js";

type PluginBuild = Parameters<
  ReturnType<typeof openNextReplacementPlugin>["setup"]
>[0];
type OnLoadCallback = Parameters<PluginBuild["onLoad"]>[1];

const sourcePath = (relativePath: string) =>
  fileURLToPath(
    new URL(`../../../open-next/src/${relativePath}`, import.meta.url),
  );

/**
 * Runs the `onLoad` callback registered by the replacement plugin on `path`.
 */
async function load(
  path: string,
  options: Parameters<typeof openNextReplacementPlugin>[0],
) {
  let onLoad: OnLoadCallback | undefined;
  const build = {
    onLoad: (_options: unknown, callback: OnLoadCallback) => {
      onLoad = callback;
    },
  } as unknown as PluginBuild;
  await openNextReplacementPlugin(options).setup(build);
  const result = await onLoad!({ path } as Parameters<OnLoadCallback>[0]);
  return result?.contents as string;
}

describe("openNextReplacementPlugin", () => {
  describe("core/util", () => {
    const path = sourcePath("core/util.ts");

    it("keeps the cache handler paths by default", async () => {
      const contents = await load(path, { target: /core\/util/ });
      expect(contents).toContain('require.resolve("./cache.cjs")');
      expect(contents).toContain('require.resolve("./composable-cache.cjs")');
    });

    it("can replace the `cacheHandlerPaths` override", async () => {
      const dir = await mkdtemp(join(tmpdir(), "replacement-"));
      const replacement = join(dir, "util.replacement.js");
      await writeFile(
        replacement,
        [
          "//#override cacheHandlerPaths",
          'const cacheHandlerPath = "";',
          'const composableCacheHandlerPath = "";',
          "//#endOverride",
        ].join("\n"),
      );

      const contents = await load(path, {
        target: /core\/util/,
        replacements: [replacement],
      });
      expect(contents).not.toContain("require.resolve(");
      expect(contents).toContain('const cacheHandlerPath = "";');
      expect(contents).toContain('const composableCacheHandlerPath = "";');
    });
  });

  describe("adapters/server-adapter", () => {
    const path = sourcePath("adapters/server-adapter.ts");

    it("keeps `process.chdir` by default", async () => {
      const contents = await load(path, { target: /server-adapter/ });
      expect(contents).toContain("process.chdir(__dirname);");
    });

    it("can delete the `setNextjsServerWorkingDirectory` override", async () => {
      const contents = await load(path, {
        target: /server-adapter/,
        deletes: ["setNextjsServerWorkingDirectory"],
      });
      expect(contents).not.toContain("process.chdir(");
      expect(contents).toContain("function setNextjsServerWorkingDirectory()");
    });
  });
});
