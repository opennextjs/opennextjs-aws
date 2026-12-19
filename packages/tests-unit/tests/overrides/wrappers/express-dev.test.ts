import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { NextConfig } from "@opennextjs/aws/adapters/config/index.js";
import nodeConverter from "@opennextjs/aws/overrides/converters/node.js";
import expressDevWrapper from "@opennextjs/aws/overrides/wrappers/express-dev.js";
import type { InternalEvent } from "@opennextjs/aws/types/open-next.js";
import { afterAll, afterEach, beforeAll, vi } from "vitest";

const { outputDir } = vi.hoisted(() => ({ outputDir: { path: "" } }));

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  NextConfig: { basePath: "" },
}));

vi.mock("@opennextjs/aws/utils/normalize-path.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@opennextjs/aws/utils/normalize-path.js")
  >()),
  getMonorepoRelativePath: () => outputDir.path,
}));

function getFreePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Starts the wrapper with a handler answering with the path it received.
 *
 * @returns The origin of the server
 */
async function startWrapper(): Promise<string> {
  const port = await getFreePort();
  vi.stubEnv("PORT", `${port}`);
  closeServer = (await expressDevWrapper.wrapper(async (event, options) => {
    const writable = options!.streamCreator!.writeHeaders({
      statusCode: 200,
      headers: {},
      cookies: [],
    });
    writable.end(`handler: ${(event as InternalEvent).rawPath}`);
    return undefined as never;
  }, nodeConverter as never)) as unknown as () => void;
  return `http://localhost:${port}`;
}

let closeServer: (() => void) | undefined;

describe("express-dev wrapper", () => {
  beforeAll(() => {
    outputDir.path = mkdtempSync(path.join(tmpdir(), "express-dev-"));
    mkdirSync(path.join(outputDir.path, "assets/images"), { recursive: true });
    writeFileSync(path.join(outputDir.path, "assets/images/a.txt"), "asset");
    mkdirSync(path.join(outputDir.path, "image-optimization-function"));
    writeFileSync(
      path.join(outputDir.path, "image-optimization-function/index.mjs"),
      "export const handler = () => {};",
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    closeServer?.();
    closeServer = undefined;
    NextConfig.basePath = "";
    vi.unstubAllEnvs();
  });

  afterAll(() => {
    rmSync(outputDir.path, { recursive: true });
    vi.restoreAllMocks();
  });

  it.each([
    ["/base", "/base"],
    ["/base", "/base/images"],
    ["", "/images"],
  ])(
    "should not redirect a directory of assets (basePath: '%s', path: %s)",
    async (basePath, pathname) => {
      NextConfig.basePath = basePath;
      const origin = await startWrapper();

      const response = await fetch(`${origin}${pathname}`, {
        redirect: "manual",
      });

      expect(response.status).toBe(200);
      expect(await response.text()).toBe(`handler: ${pathname}`);
    },
  );

  it.each(["", "/base"])(
    "should serve an asset (basePath: '%s')",
    async (basePath) => {
      NextConfig.basePath = basePath;
      const origin = await startWrapper();

      const response = await fetch(`${origin}${basePath}/images/a.txt`);

      expect(response.status).toBe(200);
      expect(await response.text()).toBe("asset");
    },
  );
});
