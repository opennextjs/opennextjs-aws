import { AsyncLocalStorage } from "node:async_hooks";

import type {
  InternalEvent,
  MiddlewareResult,
} from "@opennextjs/aws/types/open-next.js";
import { vi } from "vitest";

const { handleMiddleware, originResolve } = vi.hoisted(() => ({
  handleMiddleware: vi.fn(),
  originResolve: vi.fn(),
}));

vi.mock("@opennextjs/aws/core/createGenericHandler.js", () => ({
  createGenericHandler: vi.fn(async ({ handler }) => handler),
}));

vi.mock("@opennextjs/aws/core/resolve.js", () => ({
  resolveOriginResolver: async () => ({ resolve: originResolve }),
  resolveProxyRequest: async () => ({ proxy: vi.fn() }),
  resolveAssetResolver: async () => undefined,
  resolveTagCache: async () => ({}),
  resolveQueue: async () => ({}),
  resolveIncrementalCache: async () => ({}),
}));

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  BuildId: "build-id",
  ConfigHeaders: [],
  NextConfig: {},
  PrerenderManifest: { routes: {}, dynamicRoutes: {} },
  AppPathRoutesManifest: { "/docs/[slug]/page": "/docs/[slug]" },
  PagesManifest: {},
  RoutesManifest: {
    basePath: "",
    locales: [],
    redirects: [],
    rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
    routes: {
      static: [],
      dynamic: [{ page: "/docs/[slug]", regex: "^/docs/([^/]+?)(?:/)?$" }],
    },
  },
}));

vi.mock("@opennextjs/aws/core/routing/middleware.js", () => ({
  handleMiddleware,
}));

// The adapter expects the `AsyncLocalStorage` global of the bundled runtime.
globalThis.AsyncLocalStorage = AsyncLocalStorage;

const { handler } = await import("@opennextjs/aws/adapters/middleware.js");

function createEvent(rawPath: string, search = ""): InternalEvent {
  return {
    type: "core",
    method: "GET",
    rawPath,
    url: `https://on${rawPath}${search}`,
    headers: {},
    query: {},
    cookies: {},
    remoteAddress: "::1",
  };
}

describe("external middleware adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    handleMiddleware.mockImplementation(async (event: InternalEvent) => event);
    originResolve.mockResolvedValue({ host: "origin.example.com" });
    vi.stubGlobal("openNextConfig", { middleware: { external: true } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["/docs/s%65cret", "/d%6Fcs/secret", "/x/%2e%2e/docs/%73ecret"])(
    "forwards %s to the server with a normalized pathname",
    async (rawPath) => {
      const result = (await handler(
        createEvent(rawPath, "?q=%61"),
      )) as MiddlewareResult;

      expect(result.type).toBe("middleware");
      expect(result.internalEvent.rawPath).toBe("/docs/secret");
      expect(result.internalEvent.url).toBe("https://on/docs/secret?q=%61");
      // The server function only gets the normalized initial URL through this header.
      expect(result.internalEvent.headers["x-opennext-initial-url"]).toBe(
        "https://on/docs/secret?q=%61",
      );
      expect(result.initialURL).toBe("https://on/docs/secret?q=%61");
      expect(result.resolvedRoutes).toEqual([
        { route: "/docs/[slug]", type: "app" },
      ]);
      expect(originResolve).toHaveBeenCalledWith("/docs/secret");
    },
  );
});
