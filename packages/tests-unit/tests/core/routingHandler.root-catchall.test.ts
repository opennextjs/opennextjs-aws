import routingHandler from "@opennextjs/aws/core/routingHandler.js";
import type {
  InternalEvent,
  RoutingResult,
} from "@opennextjs/aws/types/open-next.js";
import { vi } from "vitest";

// A root catch-all matches every path, so it stops the `afterFiles` rewrites on the first rule.
vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  BuildId: "build-id",
  ConfigHeaders: [],
  NextConfig: {},
  PrerenderManifest: { routes: {}, dynamicRoutes: {} },
  AppPathRoutesManifest: { "/[...slug]/page": "/[...slug]" },
  PagesManifest: {},
  RoutesManifest: {
    basePath: "",
    locales: [],
    redirects: [],
    rewrites: {
      beforeFiles: [],
      afterFiles: [
        {
          source: "/old-promo",
          destination: "/campaigns/spring",
          regex: "^/old-promo(?:/)?$",
        },
        {
          source: "/:path*",
          destination: "https://legacy.example.com/:path*",
          regex: "^(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
        },
      ],
      fallback: [],
    },
    routes: {
      static: [],
      dynamic: [{ page: "/[...slug]", regex: "^/(.+?)(?:/)?$" }],
    },
  },
}));

vi.mock("@opennextjs/aws/core/routing/middleware.js", () => ({
  handleMiddleware: async (event: InternalEvent) => event,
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

describe("routingHandler with a root catch-all", () => {
  beforeEach(() => {
    vi.stubGlobal("openNextConfig", {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stops the afterFiles rewrites on the first rule", async () => {
    const result = (await routingHandler(
      createEvent("/old-promo"),
      {},
    )) as RoutingResult;

    expect(result.isExternalRewrite).toBe(false);
    expect(result.internalEvent.rawPath).toBe("/campaigns/spring");
    expect(result.resolvedRoutes).toEqual([
      { route: "/[...slug]", type: "app" },
    ]);
  });
});
