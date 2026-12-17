import routingHandler from "@opennextjs/aws/core/routingHandler.js";
import type {
  InternalEvent,
  RoutingResult,
} from "@opennextjs/aws/types/open-next.js";
import { vi } from "vitest";

const { handleMiddleware } = vi.hoisted(() => ({
  handleMiddleware: vi.fn(),
}));

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  BuildId: "build-id",
  ConfigHeaders: [],
  NextConfig: {
    basePath: "/docs",
    i18n: { defaultLocale: "en", locales: ["en", "fr"] },
  },
  PrerenderManifest: { routes: {}, dynamicRoutes: {} },
  AppPathRoutesManifest: {},
  PagesManifest: {
    "/admin": "pages/admin.js",
    "/blog/[slug]": "pages/blog/[slug].js",
  },
  RoutesManifest: {
    basePath: "/docs",
    locales: ["en", "fr"],
    redirects: [],
    rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
    routes: {
      static: [{ page: "/admin", regex: "^/admin(?:/)?$" }],
      dynamic: [{ page: "/blog/[slug]", regex: "^/blog/([^/]+?)(?:/)?$" }],
    },
  },
}));

vi.mock("@opennextjs/aws/core/routing/middleware.js", () => ({
  handleMiddleware,
}));

function createEvent(rawPath: string): InternalEvent {
  return {
    type: "core",
    method: "GET",
    rawPath,
    url: `https://on${rawPath}`,
    headers: {},
    query: {},
    cookies: {},
    remoteAddress: "::1",
  };
}

describe("routingHandler with an encoded basePath or locale", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    handleMiddleware.mockImplementation(async (event: InternalEvent) => event);
    vi.stubGlobal("openNextConfig", {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    "/docs/fr/admin",
    "/d%6Fcs/fr/admin",
    "/docs/%66r/admin",
    "/docs/fr/%61dmin",
    "/%64%6F%63%73/%66%72/%61%64%6D%69%6E",
  ])("routes %s as /docs/fr/admin", async (rawPath) => {
    const result = (await routingHandler(
      createEvent(rawPath),
      {},
    )) as RoutingResult;

    expect(handleMiddleware.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        rawPath: "/docs/fr/admin",
        url: "https://on/docs/fr/admin",
      }),
    );
    expect(result.internalEvent.rawPath).toBe("/docs/fr/admin");
    expect(result.resolvedRoutes).toEqual([{ route: "/admin", type: "page" }]);
  });

  it.each(["/docs/%65n/blog/s%65cret", "/d%6fcs/en/blog/secret"])(
    "routes %s as /docs/en/blog/secret",
    async (rawPath) => {
      const result = (await routingHandler(
        createEvent(rawPath),
        {},
      )) as RoutingResult;

      expect(handleMiddleware.mock.calls[0][0]).toEqual(
        expect.objectContaining({ rawPath: "/docs/en/blog/secret" }),
      );
      expect(result.internalEvent.rawPath).toBe("/docs/en/blog/secret");
      expect(result.resolvedRoutes).toEqual([
        { route: "/blog/[slug]", type: "page" },
      ]);
    },
  );
});
