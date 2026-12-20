import {
  NextConfig,
  PrerenderManifest,
  RoutesManifest,
} from "@opennextjs/aws/adapters/config/index.js";
import routingHandler, {
  splitRoutingHeaders,
} from "@opennextjs/aws/core/routingHandler.js";
import type {
  InternalEvent,
  InternalResult,
  RoutingResult,
} from "@opennextjs/aws/types/open-next.js";
import { vi } from "vitest";

const { handleMiddleware, cacheInterceptor, configHeaders, redirects } =
  vi.hoisted(() => ({
    handleMiddleware: vi.fn(),
    cacheInterceptor: vi.fn(),
    configHeaders: [] as unknown[],
    redirects: [] as unknown[],
  }));

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  BuildId: "build-id",
  ConfigHeaders: configHeaders,
  NextConfig: {},
  PrerenderManifest: { routes: {}, dynamicRoutes: {} },
  AppPathRoutesManifest: {
    "/catalog/[group]/[category]/[item]/page":
      "/catalog/[group]/[category]/[item]",
    "/catalog/[...slug]/page": "/catalog/[...slug]",
    "/blog/[slug]/page": "/blog/[slug]",
  },
  PagesManifest: {},
  RoutesManifest: {
    basePath: "",
    // The matcher reads these at import time. The locale tests set NextConfig.i18n separately.
    locales: ["en", "fr", "nl"],
    redirects,
    rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
    routes: {
      static: [
        { page: "/about", regex: "^/about(?:/)?$" },
        { page: "/admin", regex: "^/admin(?:/)?$" },
      ],
      dynamic: [
        {
          page: "/catalog/[group]/[category]/[item]",
          regex: "^/catalog/([^/]+?)/([^/]+?)/([^/]+?)(?:/)?$",
        },
        { page: "/catalog/[...slug]", regex: "^/catalog/(.+?)(?:/)?$" },
        { page: "/blog/[slug]", regex: "^/blog/([^/]+?)(?:/)?$" },
      ],
    },
  },
}));

vi.mock("@opennextjs/aws/core/routing/middleware.js", () => ({
  handleMiddleware,
}));

vi.mock("@opennextjs/aws/core/routing/cacheInterceptor.js", () => ({
  cacheInterceptor,
}));

/**
 * Creates an internal event for a path.
 *
 * @param rawPath The rawPath of the event
 * @param url The URL of the event, defaults to the rawPath on `https://on`
 * @returns The event
 */
function createEvent(rawPath: string, url = `https://on${rawPath}`) {
  return {
    type: "core",
    method: "GET",
    rawPath,
    url,
    headers: {},
    query: {},
    cookies: {},
    remoteAddress: "::1",
  } satisfies InternalEvent;
}

describe("routingHandler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    handleMiddleware.mockImplementation(async (event: InternalEvent) => event);
    cacheInterceptor.mockImplementation(async (event: InternalEvent) => event);
    vi.stubGlobal("openNextConfig", {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    NextConfig.basePath = undefined;
  });

  it("routes a request with concrete params", async () => {
    const result = (await routingHandler(
      createEvent("/catalog/new/alpha/a"),
      {},
    )) as RoutingResult;

    expect(result.internalEvent.rawPath).toBe("/catalog/new/alpha/a");
    expect(result.resolvedRoutes).toEqual([
      { route: "/catalog/[group]/[category]/[item]", type: "app" },
      { route: "/catalog/[...slug]", type: "app" },
    ]);
  });

  it.each([
    "/catalog/new/missing/%5Bitem%5D",
    "/catalog/new/missing/[item]",
    "/catalog/new/%5Bcategory%5D/a",
    "/catalog/%5B...slug%5D",
    "/blog/%5Bslug%5D",
  ])(
    "routes a request with a dynamic segment placeholder value to the 404 page: %s",
    async (rawPath) => {
      const result = (await routingHandler(
        createEvent(rawPath),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/404");
      expect(result.internalEvent.url).toBe("https://on/404");
      expect(
        result.internalEvent.headers["x-middleware-response-cache-control"],
      ).toBe("private, no-cache, no-store, max-age=0, must-revalidate");
      expect(result.resolvedRoutes).toEqual([]);
      expect(result.isExternalRewrite).toBe(false);
    },
  );

  it("checks the normalized URL pathname", async () => {
    // The pathname is normalized to `/catalog/new/missing/[item]/`, which is redirected like Next.js does.
    // The redirect target is routed to the 404 page (see above).
    const result = (await routingHandler(
      createEvent("/catalog/new/missing/[item]/%2e"),
      {},
    )) as InternalResult;

    expect(result.statusCode).toBe(308);
    expect(result.headers.Location).toBe("/catalog/new/missing/[item]");
  });

  it.each([
    ["/foo/../catalog/new/alpha/a", "/catalog/new/alpha/a"],
    ["/foo/%2e%2e/catalog/new/alpha/a", "/catalog/new/alpha/a"],
    ["/foo/%2E%2E/catalog/new/alpha/a", "/catalog/new/alpha/a"],
    ["/foo/.%2e/catalog/new/alpha/a", "/catalog/new/alpha/a"],
    ["/./catalog/new/alpha/a", "/catalog/new/alpha/a"],
    ["/%2e/catalog/new/alpha/a", "/catalog/new/alpha/a"],
    // A prefix excluded by a negative lookahead matcher (i.e. `/((?!api|_next/static).*)`)
    ["/api/%2e%2e/admin", "/admin"],
    // The URL parser handles a backslash as a slash and removes tabs and new lines
    ["/foo\\..\\catalog/new/alpha/a", "/catalog/new/alpha/a"],
    ["/foo/.\t./catalog/new/alpha/a", "/catalog/new/alpha/a"],
    ["/foo/.\n./catalog/new/alpha/a", "/catalog/new/alpha/a"],
    // A fragment is not part of the pathname
    ["/catalog/new/alpha/a#fragment", "/catalog/new/alpha/a"],
  ])(
    "matches the middleware against the normalized pathname: %s",
    async (rawPath, normalizedPath) => {
      const result = (await routingHandler(
        createEvent(`${rawPath}`, `https://on${rawPath}?q=1`),
        {},
      )) as RoutingResult;

      expect(handleMiddleware.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          rawPath: normalizedPath,
          url: `https://on${normalizedPath}?q=1`,
        }),
      );
      expect(result.internalEvent.rawPath).toBe(normalizedPath);
    },
  );

  it("uses the URL pathname when the rawPath is a different path", async () => {
    await routingHandler(
      createEvent("/public", "https://on/catalog/new/alpha/a?q=1"),
      {},
    );

    expect(handleMiddleware.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        rawPath: "/catalog/new/alpha/a",
        url: "https://on/catalog/new/alpha/a?q=1",
      }),
    );
  });

  it.each([
    "/_next/data/build-id/catch/a/..json",
    "/_next/data/build-id/catch/a/...json",
    "/_next/data/build-id/catch/a/%2e%2e.json",
    "/_next/data/build-id/catch/a/%2E%2E.json",
    "/_next/data/build-id/catch/a/.%2e.json",
    "/_next/data/build-id/catch/a/%2e.json",
    "/_next/data/build-id/catch/...json",
    "/_next/data/build-id/..json",
  ])(
    "returns a 404 without running the middleware when the rawPath and URL pathname differ: %s",
    async (rawPath) => {
      const result = (await routingHandler(
        createEvent(rawPath),
        {},
      )) as InternalResult;

      expect(result.statusCode).toBe(404);
      expect(result.headers["cache-control"]).toBe(
        "private, no-cache, no-store, max-age=0, must-revalidate",
      );
      expect(handleMiddleware).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["/_next/data/build-id/catch/a.json", "/catch/a"],
    ["/_next/data/build-id/catch/a%20b.json", "/catch/a%20b"],
    ["/_next/data/build-id/catch/a..json", "/catch/a."],
    ["/_next/data/build-id/catch/.a.json", "/catch/.a"],
  ])(
    "routes data requests whose rawPath is the URL pathname: %s",
    async (rawPath, pagePath) => {
      await routingHandler(createEvent(rawPath), {});

      expect(handleMiddleware.mock.calls[0][0].rawPath).toBe(pagePath);
    },
  );

  it("redirects a data request with a trailing slash to the page like Next.js", async () => {
    const result = (await routingHandler(
      createEvent("/_next/data/build-id/catch/a/.json"),
      {},
    )) as InternalResult;

    expect(result.statusCode).toBe(308);
    expect(result.headers.Location).toBe("/catch/a");
    expect(handleMiddleware).not.toHaveBeenCalled();
  });

  it("does not redirect the index data request with a basePath and without trailingSlash", async () => {
    NextConfig.basePath = "/base";

    const result = await routingHandler(
      createEvent("/base/_next/data/build-id/index.json"),
      {},
    );

    expect(result).not.toHaveProperty("statusCode");
    expect(handleMiddleware.mock.calls[0][0].rawPath).toBe("/base");
  });

  describe("with trailingSlash", () => {
    beforeEach(() => {
      NextConfig.trailingSlash = true;
    });

    afterEach(() => {
      NextConfig.trailingSlash = undefined;
    });

    it.each([
      ["/admin/", "/admin/"],
      ["/_next/data/build-id/admin.json", "/admin/"],
      ["/_next/data/build-id/index.json", "/"],
      ["/_next/data/build-id/admin/.json", "/admin/"],
      ["/docs/v1.2", "/docs/v1.2"],
      ["/_next/data/build-id/docs/v1.2.json", "/docs/v1.2"],
      // A data request is routed like its path, whatever the route type (API route, Route Handler, App page)
      ["/api/hello/", "/api/hello/"],
      ["/_next/data/build-id/api/hello.json", "/api/hello/"],
    ])(
      "runs the middleware on the canonical page pathname for %s like Next.js",
      async (rawPath, pagePath) => {
        await routingHandler(createEvent(rawPath), {});

        expect(handleMiddleware.mock.calls[0][0].rawPath).toBe(pagePath);
      },
    );

    it.each([
      ["/docs/v1.2/", "/docs/v1.2"],
      ["/_next/data/build-id/docs/v1.2/.json", "/docs/v1.2"],
    ])(
      "redirects %s to the canonical pathname without running the middleware",
      async (rawPath, location) => {
        const result = (await routingHandler(
          createEvent(rawPath),
          {},
        )) as InternalResult;

        expect(result.statusCode).toBe(308);
        expect(result.headers.Location).toBe(location);
        expect(handleMiddleware).not.toHaveBeenCalled();
      },
    );

    it("runs the middleware on the canonical pathname for a POST data request", async () => {
      await routingHandler(
        {
          ...createEvent("/_next/data/build-id/api/hello.json"),
          method: "POST",
        },
        {},
      );

      expect(handleMiddleware.mock.calls[0][0].method).toBe("POST");
      expect(handleMiddleware.mock.calls[0][0].rawPath).toBe("/api/hello/");
    });

    it("serves the page data from the canonical page pathname", async () => {
      const result = (await routingHandler(
        createEvent("/_next/data/build-id/admin.json"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.url).toBe(
        "https://on/admin/?__nextDataReq=1",
      );
      expect(result.internalEvent.headers["x-nextjs-data"]).toBe("1");
      expect(result.resolvedRoutes).toEqual([
        { route: "/admin", type: "page" },
      ]);
    });

    it.each([
      "/_next/data/build-id/catch/a/%2e.json",
      "/_next/data/build-id/catch/a/%2e%2e.json",
    ])(
      "returns a 404 without running the middleware when the rawPath and URL pathname differ: %s",
      async (rawPath) => {
        const result = (await routingHandler(
          createEvent(rawPath),
          {},
        )) as InternalResult;

        expect(result.statusCode).toBe(404);
        expect(handleMiddleware).not.toHaveBeenCalled();
      },
    );

    it("returns a 404 without running the middleware for a nested data request", async () => {
      const result = (await routingHandler(
        createEvent("/_next/data/build-id/_next/data/build-id/admin.json.json"),
        {},
      )) as InternalResult;

      expect(result.statusCode).toBe(404);
      expect(handleMiddleware).not.toHaveBeenCalled();
    });
  });

  it("matches next.config headers against the normalized pathname", async () => {
    configHeaders.push({
      source: "/catalog/:path*",
      regex: "^/catalog(?:/(.*))?$",
      headers: [{ key: "x-frame-options", value: "DENY" }],
    });

    try {
      const result = (await routingHandler(
        createEvent("/foo/%2e%2e/catalog/new/alpha/a"),
        {},
      )) as RoutingResult;

      expect(
        result.internalEvent.headers[
          "x-opennext-next-config-response-x-frame-options"
        ],
      ).toBe("DENY");
    } finally {
      configHeaders.length = 0;
    }
  });

  it("matches next.config redirects against the normalized pathname", async () => {
    redirects.push({
      source: "/catalog/:path*",
      destination: "/login",
      regex: "^/catalog(?:/(.*))?$",
      statusCode: 307,
    });

    try {
      const result = (await routingHandler(
        createEvent("/foo/%2e%2e/catalog/new/alpha/a"),
        {},
      )) as InternalResult;

      expect(result.statusCode).toBe(307);
      expect(result.headers.Location).toBe("/login");
      expect(handleMiddleware).not.toHaveBeenCalled();
    } finally {
      redirects.length = 0;
    }
  });

  it.each([
    [
      "/foo/%252e%252e/catalog/new/alpha/a",
      "/foo/%252e%252e/catalog/new/alpha/a",
    ],
    // The escapes that stay encoded are uppercased
    ["/foo/..%2fcatalog/x", "/foo/..%2Fcatalog/x"],
  ])(
    "keeps encoded paths that are not dot segments: %s",
    async (rawPath, expected) => {
      await routingHandler(createEvent(rawPath), {});

      expect(handleMiddleware.mock.calls[0][0].rawPath).toBe(expected);
    },
  );

  it("does not pass the dynamic route to the cache interceptor", async () => {
    vi.stubGlobal("openNextConfig", {
      dangerous: { enableCacheInterception: true },
    });

    await routingHandler(createEvent("/catalog/new/missing/%5Bitem%5D"), {});

    expect(cacheInterceptor).toHaveBeenCalledWith(
      expect.objectContaining({ rawPath: "/404" }),
      [],
    );
  });

  it("does not affect external rewrites", async () => {
    handleMiddleware.mockImplementation(async (event: InternalEvent) => ({
      ...event,
      rawPath: "/catalog/new/missing/[item]",
      url: "https://external.com/catalog/new/missing/[item]",
      isExternalRewrite: true,
    }));

    const result = (await routingHandler(
      createEvent("/catalog/new/missing/[item]"),
      {},
    )) as RoutingResult;

    expect(result.isExternalRewrite).toBe(true);
    expect(result.internalEvent.rawPath).toBe("/catalog/new/missing/[item]");
    expect(result.internalEvent.url).toBe(
      "https://external.com/catalog/new/missing/[item]",
    );
  });

  it.each([
    "x-middleware-rewrite",
    "x-middleware-redirect",
    "x-middleware-set-cookie",
    "x-middleware-skip",
    "x-middleware-override-headers",
    "x-middleware-next",
    "x-now-route-matches",
    "x-matched-path",
    "x-nextjs-data",
    "x-next-resume-state-length",
    "next-resume",
  ])("strips the internal %s header from the request", async (header) => {
    const event = createEvent("/catalog/new/alpha/a");
    event.headers = { [header]: "1", "x-custom": "value" };

    const result = (await routingHandler(event, {})) as RoutingResult;

    // The header must be stripped before the middleware runs
    expect(handleMiddleware.mock.calls[0][0].headers).not.toHaveProperty(
      header,
    );
    expect(result.internalEvent.headers).not.toHaveProperty(header);
    expect(result.internalEvent.headers).toEqual(
      expect.objectContaining({ "x-custom": "value" }),
    );
  });

  it("does not affect middleware responses", async () => {
    const response = {
      type: "core",
      statusCode: 200,
      headers: {},
      body: undefined,
      isBase64Encoded: false,
    };
    handleMiddleware.mockResolvedValue(response);

    const result = await routingHandler(
      createEvent("/catalog/new/missing/[item]"),
      {},
    );

    expect(result).toBe(response);
  });

  describe("percent-encoded unreserved characters", () => {
    it.each([
      "/c%61talog/new/alpha/a",
      "/%63%61%74%61%6C%6F%67/new/alpha/a",
      "/catalog/n%65w/alph%61/%61",
      "/catalog/new/alpha/a",
    ])("routes %s as the decoded pathname", async (rawPath) => {
      const result = (await routingHandler(
        createEvent(rawPath),
        {},
      )) as RoutingResult;

      // The middleware and the routes must all handle the same pathname
      expect(handleMiddleware.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          rawPath: "/catalog/new/alpha/a",
          url: "https://on/catalog/new/alpha/a",
        }),
      );
      expect(result.internalEvent.rawPath).toBe("/catalog/new/alpha/a");
      expect(result.internalEvent.url).toBe("https://on/catalog/new/alpha/a");
      expect(result.initialURL).toBe("https://on/catalog/new/alpha/a");
      expect(result.resolvedRoutes).toEqual([
        { route: "/catalog/[group]/[category]/[item]", type: "app" },
        { route: "/catalog/[...slug]", type: "app" },
      ]);
    });

    it("does not decode the query string", async () => {
      const result = (await routingHandler(
        createEvent(
          "/c%61talog/new/alpha/a",
          "https://on/c%61talog/new/alpha/a?q=%61&path=/c%61talog",
        ),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.url).toBe(
        "https://on/catalog/new/alpha/a?q=%61&path=/c%61talog",
      );
    });

    it.each([
      // An encoded path delimiter does not create a segment
      "/catalog/new/alpha%2Fa",
      // An encoded `%` is not decoded twice
      "/catalog/new/alpha/%2561",
      // Reserved characters
      "/catalog/new/alpha/%40a%2B",
      // Characters that can not be in a pathname
      "/catalog/new/alpha/%20%C3%A9",
    ])("routes %s as received", async (rawPath) => {
      const event = createEvent(rawPath);

      const result = (await routingHandler(event, {})) as RoutingResult;

      expect(handleMiddleware.mock.calls[0][0]).toBe(event);
      expect(result.internalEvent.rawPath).toBe(rawPath);
      expect(result.internalEvent.url).toBe(`https://on${rawPath}`);
    });

    it.each(["/catalog/new/alpha/%c3%a9", "/c%61talog/new/alpha/%C3%a9"])(
      "routes %s with the escapes that stay encoded uppercased",
      async (rawPath) => {
        const result = (await routingHandler(
          createEvent(rawPath),
          {},
        )) as RoutingResult;

        expect(handleMiddleware.mock.calls[0][0]).toEqual(
          expect.objectContaining({
            rawPath: "/catalog/new/alpha/%C3%A9",
            url: "https://on/catalog/new/alpha/%C3%A9",
          }),
        );
        expect(result.internalEvent.rawPath).toBe("/catalog/new/alpha/%C3%A9");
      },
    );

    it.each(["/c%61talog/new/alpha/%ZZ", "/c%61talog/new/alpha/%"])(
      "routes the malformed pathname %s as received",
      async (rawPath) => {
        const event = createEvent(rawPath);

        const result = (await routingHandler(event, {})) as RoutingResult;

        expect(handleMiddleware.mock.calls[0][0]).toBe(event);
        // No route matches the pathname as received
        expect(result.internalEvent.rawPath).toBe("/404");
        expect(result.resolvedRoutes).toEqual([]);
      },
    );

    it("does not modify the incoming event", async () => {
      const event = createEvent("/c%61talog/new/alpha/a");

      await routingHandler(event, {});

      expect(event.rawPath).toBe("/c%61talog/new/alpha/a");
      expect(event.url).toBe("https://on/c%61talog/new/alpha/a");
    });

    it("uses the decoded URL pathname as the rawPath", async () => {
      const result = (await routingHandler(
        createEvent(
          "/c%61talog/new/alpha/a",
          "https://on/catalog/n%65w/alpha/a",
        ),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/catalog/new/alpha/a");
      expect(result.internalEvent.url).toBe("https://on/catalog/new/alpha/a");
    });

    it("handles an encoded data request as a data request", async () => {
      await routingHandler(
        createEvent("/_next/d%61ta/build-id/c%61talog/new/alpha/a%2Ejson"),
        {},
      );

      expect(handleMiddleware.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          rawPath: "/catalog/new/alpha/a",
          query: expect.objectContaining({ __nextDataReq: "1" }),
        }),
      );
    });

    it("applies the `next.config` headers of the decoded pathname", async () => {
      configHeaders.push({
        source: "/catalog/:path*",
        regex: "^/catalog(?:/(.*))?$",
        headers: [{ key: "x-catalog", value: "1" }],
      });

      try {
        const result = (await routingHandler(
          createEvent("/c%61talog/new/alpha/a"),
          {},
        )) as RoutingResult;

        expect(result.internalEvent.headers).toEqual(
          expect.objectContaining({
            "x-opennext-next-config-response-x-catalog": "1",
          }),
        );
      } finally {
        configHeaders.length = 0;
      }
    });
  });

  describe("next.config and middleware response headers", () => {
    const CONFIG_PREFIX = "x-opennext-next-config-response-";
    const MIDDLEWARE_PREFIX = "x-middleware-response-";

    beforeEach(() => {
      configHeaders.length = 0;
      configHeaders.push({
        source: "/(.*)",
        regex: "^/.*$",
        headers: [
          // Only differs by case from the middleware header.
          { key: "X-Both", value: "next.config" },
          { key: "x-config-only", value: "next.config" },
        ],
      });
      handleMiddleware.mockImplementation(async (event: InternalEvent) => ({
        ...event,
        responseHeaders: {
          "x-both": "middleware",
          "x-middleware-only": "middleware",
        },
      }));
    });

    afterEach(() => {
      configHeaders.length = 0;
    });

    it("keeps them apart and both values of a shared header by default", async () => {
      const result = (await routingHandler(
        createEvent("/catalog/new/alpha/a"),
        {},
      )) as RoutingResult;

      const { headers } = result.internalEvent;
      expect(headers[`${CONFIG_PREFIX}x-both`]).toBe("next.config");
      expect(headers[`${CONFIG_PREFIX}x-config-only`]).toBe("next.config");
      expect(headers[`${MIDDLEWARE_PREFIX}x-both`]).toBe("middleware");
      expect(headers[`${MIDDLEWARE_PREFIX}x-middleware-only`]).toBe(
        "middleware",
      );
      expect(headers[`${MIDDLEWARE_PREFIX}x-config-only`]).toBeUndefined();
    });

    it("keeps every `Set-Cookie` of the `next.config` headers on the event", async () => {
      configHeaders.length = 0;
      configHeaders.push(
        {
          source: "/(.*)",
          regex: "^/.*$",
          headers: [
            { key: "Set-Cookie", value: "first=1; Path=/" },
            { key: "Set-Cookie", value: "second=2; Path=/" },
          ],
        },
        {
          source: "/catalog/:path*",
          regex: "^/catalog(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
          headers: [{ key: "Set-Cookie", value: "third=3; Path=/" }],
        },
      );

      const result = (await routingHandler(
        createEvent("/catalog/new/alpha/a"),
        {},
      )) as RoutingResult;

      const { headers } = result.internalEvent;
      expect(headers[`${CONFIG_PREFIX}set-cookie`]).toBe(
        "first=1; Path=/,second=2; Path=/,third=3; Path=/",
      );
      const { requestHeaders, responseHeaders } = splitRoutingHeaders(headers);
      expect(requestHeaders["set-cookie"]).toBeUndefined();
      expect(responseHeaders["set-cookie"]).toBe(
        "first=1; Path=/,second=2; Path=/,third=3; Path=/",
      );
    });

    it("drops the next.config value of a shared header with middlewareHeadersOverrideNextConfigHeaders", async () => {
      vi.stubGlobal("openNextConfig", {
        dangerous: { middlewareHeadersOverrideNextConfigHeaders: true },
      });

      const result = (await routingHandler(
        createEvent("/catalog/new/alpha/a"),
        {},
      )) as RoutingResult;

      const { headers } = result.internalEvent;
      expect(headers[`${CONFIG_PREFIX}x-both`]).toBeUndefined();
      expect(headers[`${CONFIG_PREFIX}x-config-only`]).toBe("next.config");
      expect(headers[`${MIDDLEWARE_PREFIX}x-both`]).toBe("middleware");
      expect(headers[`${MIDDLEWARE_PREFIX}x-middleware-only`]).toBe(
        "middleware",
      );
    });

    it.each([
      ["private, no-store", "public, s-maxage=300", "private, no-store"],
      ["no-cache", "private", "private, no-cache"],
      ["s-maxage=60", "public, s-maxage=300", "public, s-maxage=300"],
    ])(
      "merges cache hit %s with routing policy %s",
      async (cached, configured, expected) => {
        vi.stubGlobal("openNextConfig", {
          dangerous: { enableCacheInterception: true },
        });
        configHeaders[0].headers.push({
          key: "Cache-Control",
          value: configured,
        });
        cacheInterceptor.mockResolvedValue({
          type: "core",
          statusCode: 200,
          headers: { "cache-control": cached },
          body: new ReadableStream(),
          isBase64Encoded: false,
        });
        const result = (await routingHandler(
          createEvent("/catalog/new/alpha/a"),
          {},
        )) as InternalResult;
        expect(result.headers["cache-control"]).toBe(expected);
      },
    );

    it("strips next.config response headers sent by the client", async () => {
      configHeaders.length = 0;
      const event = createEvent("/catalog/new/alpha/a");
      const result = (await routingHandler(
        {
          ...event,
          headers: { [`${CONFIG_PREFIX}content-security-policy`]: "spoofed" },
        },
        {},
      )) as RoutingResult;

      expect(
        result.internalEvent.headers[`${CONFIG_PREFIX}content-security-policy`],
      ).toBeUndefined();
    });

    it.each([
      [false, "next.config"],
      [true, "middleware"],
    ])(
      "applies them to a result without a prefix (middleware override: %s)",
      async (override, expected) => {
        vi.stubGlobal("openNextConfig", {
          dangerous: {
            enableCacheInterception: true,
            middlewareHeadersOverrideNextConfigHeaders: override,
          },
        });
        cacheInterceptor.mockImplementation(async () => ({
          type: "core",
          statusCode: 200,
          headers: {},
          body: new ReadableStream(),
          isBase64Encoded: false,
        }));

        const result = (await routingHandler(
          createEvent("/catalog/new/alpha/a"),
          {},
        )) as InternalResult;

        expect(result.headers).toEqual({
          "x-both": expected,
          "x-config-only": "next.config",
          "x-middleware-only": "middleware",
        });
      },
    );

    it("keeps cached headers when headersAndCookiesPriority returns handler", async () => {
      vi.stubGlobal("openNextConfig", {
        dangerous: {
          enableCacheInterception: true,
          headersAndCookiesPriority: () => "handler",
        },
      });
      cacheInterceptor.mockImplementation(async () => ({
        type: "core",
        statusCode: 200,
        headers: {
          "content-security-policy": "script-src 'sha256-abc'",
          "x-config-only": "cached",
          "x-both": "cached",
        },
        body: new ReadableStream(),
        isBase64Encoded: false,
      }));

      const result = (await routingHandler(
        createEvent("/catalog/new/alpha/a"),
        {},
      )) as InternalResult;

      expect(result.headers).toMatchInlineSnapshot(`
        {
          "content-security-policy": "script-src 'sha256-abc'",
          "x-both": "cached",
          "x-config-only": "cached",
          "x-middleware-only": "middleware",
        }
      `);
    });

    // Like the other headers, the `next.config` cookies replace the middleware ones unless
    // `middlewareHeadersOverrideNextConfigHeaders` is set. The result is merged with the cached cookies.
    it.each([
      ["middleware", false, ["cached=1; Path=/", "cfg=1; Path=/"]],
      ["handler", false, ["cfg=1; Path=/", "cached=1; Path=/"]],
      ["middleware", true, ["cached=1; Path=/", "mw=1; Path=/"]],
      ["handler", true, ["mw=1; Path=/", "cached=1; Path=/"]],
    ] as const)(
      "merges the cached and routing set-cookie headers on cache-interception hits when headersAndCookiesPriority returns %s (middleware override: %s)",
      async (priority, override, expectedCookies) => {
        vi.stubGlobal("openNextConfig", {
          dangerous: {
            enableCacheInterception: true,
            headersAndCookiesPriority: () => priority,
            middlewareHeadersOverrideNextConfigHeaders: override,
          },
        });
        configHeaders.push({
          source: "/(.*)",
          regex: "^/.*$",
          headers: [{ key: "Set-Cookie", value: "cfg=1; Path=/" }],
        });
        handleMiddleware.mockImplementation(async (event: InternalEvent) => ({
          ...event,
          responseHeaders: {
            "set-cookie": ["mw=1; Path=/"],
          },
        }));
        cacheInterceptor.mockImplementation(async () => ({
          type: "core",
          statusCode: 200,
          headers: {
            "set-cookie": "cached=1; Path=/",
          },
          body: new ReadableStream(),
          isBase64Encoded: false,
        }));

        const result = (await routingHandler(
          createEvent("/catalog/new/alpha/a"),
          {},
        )) as InternalResult;

        expect(result.headers["set-cookie"]).toEqual(expectedCookies);
      },
    );

    it("keeps every `Set-Cookie` of the `next.config` headers on cache-interception hits", async () => {
      vi.stubGlobal("openNextConfig", {
        dangerous: { enableCacheInterception: true },
      });
      configHeaders.push(
        {
          source: "/(.*)",
          regex: "^/.*$",
          headers: [
            { key: "Set-Cookie", value: "first=1; Path=/" },
            { key: "Set-Cookie", value: "second=2; Path=/" },
          ],
        },
        {
          source: "/catalog/:path*",
          regex: "^/catalog(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
          headers: [{ key: "Set-Cookie", value: "third=3; Path=/" }],
        },
      );
      handleMiddleware.mockImplementation(
        async (event: InternalEvent) => event,
      );
      cacheInterceptor.mockImplementation(async () => ({
        type: "core",
        statusCode: 200,
        headers: {},
        body: new ReadableStream(),
        isBase64Encoded: false,
      }));

      const result = (await routingHandler(
        createEvent("/catalog/new/alpha/a"),
        {},
      )) as InternalResult;

      expect(result.headers["set-cookie"]).toEqual([
        "first=1; Path=/",
        "second=2; Path=/",
        "third=3; Path=/",
      ]);
    });

    it("passes the request headers with the middleware response headers to headersAndCookiesPriority on cache-interception hits", async () => {
      const headersAndCookiesPriority = vi.fn((event: InternalEvent) =>
        event.headers["x-headers-priority"] === "handler"
          ? "handler"
          : "middleware",
      );
      vi.stubGlobal("openNextConfig", {
        dangerous: {
          enableCacheInterception: true,
          headersAndCookiesPriority,
        },
      });
      handleMiddleware.mockImplementation(async (event: InternalEvent) => ({
        ...event,
        responseHeaders: {
          "x-both": "middleware",
          "x-headers-priority": "handler",
        },
      }));
      cacheInterceptor.mockImplementation(async () => ({
        type: "core",
        statusCode: 200,
        headers: { "x-both": "cached" },
        body: new ReadableStream(),
        isBase64Encoded: false,
      }));

      const result = (await routingHandler(
        {
          ...createEvent("/catalog/new/alpha/a"),
          headers: { "x-client": "client" },
        },
        {},
      )) as InternalResult;

      // Same headers as the event the server path passes (see `splitRoutingHeaders`):
      // no `next.config` headers and no prefixed headers.
      expect(headersAndCookiesPriority).toHaveBeenCalledTimes(1);
      expect(headersAndCookiesPriority.mock.calls[0][0].headers).toEqual({
        "x-client": "client",
        "x-both": "middleware",
        "x-headers-priority": "handler",
      });
      expect(result.headers).toEqual({
        "x-both": "cached",
        "x-config-only": "next.config",
        "x-headers-priority": "handler",
      });
    });

    it.each([
      [false, "next.config"],
      [true, "middleware"],
    ])(
      "keeps next.config vs middleware precedence for headers absent from the cached entry when headersAndCookiesPriority returns handler (middleware override: %s)",
      async (override, expected) => {
        vi.stubGlobal("openNextConfig", {
          dangerous: {
            enableCacheInterception: true,
            headersAndCookiesPriority: () => "handler",
            middlewareHeadersOverrideNextConfigHeaders: override,
          },
        });
        cacheInterceptor.mockImplementation(async () => ({
          type: "core",
          statusCode: 200,
          headers: {
            "content-security-policy": "script-src 'sha256-abc'",
          },
          body: new ReadableStream(),
          isBase64Encoded: false,
        }));

        const result = (await routingHandler(
          createEvent("/catalog/new/alpha/a"),
          {},
        )) as InternalResult;

        expect(result.headers).toEqual({
          "content-security-policy": "script-src 'sha256-abc'",
          "x-both": expected,
          "x-config-only": "next.config",
          "x-middleware-only": "middleware",
        });
      },
    );

    it.each([
      [false, "next.config"],
      [true, "middleware"],
    ])(
      "applies them to an asset result without a prefix (middleware override: %s)",
      async (override, expected) => {
        vi.stubGlobal("openNextConfig", {
          dangerous: { middlewareHeadersOverrideNextConfigHeaders: override },
        });

        const result = (await routingHandler(
          createEvent("/catalog/new/alpha/a"),
          {
            assetResolver: {
              name: "test",
              maybeGetAssetResult: async () => ({
                type: "core",
                statusCode: 200,
                headers: {},
                body: new ReadableStream(),
                isBase64Encoded: false,
              }),
            },
          },
        )) as InternalResult;

        expect(result.headers).toEqual({
          "x-both": expected,
          "x-config-only": "next.config",
          "x-middleware-only": "middleware",
        });
      },
    );
  });

  // See https://github.com/opennextjs/opennextjs-aws/issues/1299
  it("applies every matching afterFiles rewrite, in order", async () => {
    RoutesManifest.rewrites.afterFiles.push(
      { source: "/a", destination: "/b", regex: "^/a(?:/)?$" },
      {
        source: "/b",
        destination: "/catalog/new/alpha/a",
        regex: "^/b(?:/)?$",
      },
    );

    try {
      const result = (await routingHandler(
        createEvent("/a"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/catalog/new/alpha/a");
    } finally {
      RoutesManifest.rewrites.afterFiles.length = 0;
    }
  });

  // `beforeFiles` rewrites chain unconditionally, even when the rewritten path
  // matches a route.
  it("applies every matching beforeFiles rewrite, in order", async () => {
    RoutesManifest.rewrites.beforeFiles.push(
      { source: "/a", destination: "/blog/hello", regex: "^/a(?:/)?$" },
      {
        source: "/blog/hello",
        destination: "/catalog/new/alpha/a",
        regex: "^/blog/hello(?:/)?$",
      },
    );

    try {
      const result = (await routingHandler(
        createEvent("/a"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/catalog/new/alpha/a");
    } finally {
      RoutesManifest.rewrites.beforeFiles.length = 0;
    }
  });

  it.each([
    ["a static route", "/about", "^/about(?:/)?$"],
    ["a dynamic route", "/blog/hello", "^/blog/hello(?:/)?$"],
  ])(
    "stops the afterFiles rewrites at %s",
    async (_matched, destination, destinationRegex) => {
      RoutesManifest.rewrites.afterFiles.push(
        { source: "/a", destination, regex: "^/a(?:/)?$" },
        {
          source: destination,
          destination: "/catalog/new/alpha/a",
          regex: destinationRegex,
        },
      );

      try {
        const result = (await routingHandler(
          createEvent("/a"),
          {},
        )) as RoutingResult;

        expect(result.internalEvent.rawPath).toBe(destination);
      } finally {
        RoutesManifest.rewrites.afterFiles.length = 0;
      }
    },
  );

  it("stops the afterFiles rewrites at a public file", async () => {
    RoutesManifest.rewrites.afterFiles.push(
      { source: "/a", destination: "/public.txt", regex: "^/a(?:/)?$" },
      {
        source: "/public.txt",
        destination: "/catalog/new/alpha/a",
        regex: "^/public\\.txt(?:/)?$",
      },
    );
    const assetResult = {
      type: "core",
      statusCode: 200,
      headers: {},
      body: new ReadableStream(),
      isBase64Encoded: false,
    };

    try {
      const result = await routingHandler(createEvent("/a"), {
        assetResolver: {
          name: "test",
          maybeGetAssetResult: async (event: InternalEvent) =>
            event.rawPath === "/public.txt" ? assetResult : undefined,
        },
      });

      expect(result).toBe(assetResult);
    } finally {
      RoutesManifest.rewrites.afterFiles.length = 0;
    }
  });

  it("stops the afterFiles rewrites at the image optimizer", async () => {
    RoutesManifest.rewrites.afterFiles.push(
      { source: "/a", destination: "/_next/image", regex: "^/a(?:/)?$" },
      {
        source: "/_next/image",
        destination: "/catalog/new/alpha/a",
        regex: "^/_next/image(?:/)?$",
      },
    );
    RoutesManifest.rewrites.fallback.push({
      source: "/:path*",
      destination: "/catalog/new/alpha/a",
      regex: "^/((?:[^/]+?)(?:/(?:[^/]+?))*)?(?:/)?$",
    });

    try {
      const result = (await routingHandler(
        createEvent("/a"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/_next/image");
    } finally {
      RoutesManifest.rewrites.afterFiles.length = 0;
      RoutesManifest.rewrites.fallback.length = 0;
    }
  });

  it("stops fallback rewrites at the image optimizer, including with basePath and trailing slash", async () => {
    NextConfig.basePath = "/docs";
    RoutesManifest.rewrites.fallback.push(
      {
        source: "/docs/img",
        destination: "/docs/_next/image/",
        regex: "^/docs/img(?:/)?$",
      },
      {
        source: "/docs/_next/image",
        destination: "/docs/about",
        regex: "^/docs/_next/image(?:/)?$",
      },
    );

    try {
      const result = (await routingHandler(
        createEvent("/docs/img"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/docs/_next/image/");
    } finally {
      RoutesManifest.rewrites.fallback.length = 0;
      delete NextConfig.basePath;
    }
  });

  it("does not treat /_next/image prefix lookalikes or paths outside basePath as the image optimizer", async () => {
    NextConfig.basePath = "/docs";
    RoutesManifest.rewrites.afterFiles.push(
      {
        source: "/docs/a",
        destination: "/docs/_next/image-gallery",
        regex: "^/docs/a(?:/)?$",
      },
      {
        source: "/docs/_next/image-gallery",
        destination: "/_next/image",
        regex: "^/docs/_next/image-gallery(?:/)?$",
      },
      {
        source: "/_next/image",
        destination: "/about",
        regex: "^/_next/image(?:/)?$",
      },
    );

    try {
      const result = (await routingHandler(
        createEvent("/docs/a"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/about");
    } finally {
      RoutesManifest.rewrites.afterFiles.length = 0;
      delete NextConfig.basePath;
    }
  });

  // A `fallback: false` route that is not pregenerated resolves to nothing, so
  // Next.js keeps evaluating the rewrites.
  it("keeps applying rewrites after an unpregenerated fallback: false path", async () => {
    RoutesManifest.rewrites.afterFiles.push(
      { source: "/a", destination: "/blog/hello", regex: "^/a(?:/)?$" },
      {
        source: "/blog/hello",
        destination: "/catalog/new/alpha/a",
        regex: "^/blog/hello(?:/)?$",
      },
    );
    Object.assign(PrerenderManifest.dynamicRoutes, {
      "/blog/[slug]": { routeRegex: "^/blog/([^/]+?)(?:/)?$", fallback: false },
    });

    try {
      const result = (await routingHandler(
        createEvent("/a"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/catalog/new/alpha/a");
    } finally {
      RoutesManifest.rewrites.afterFiles.length = 0;
      delete (PrerenderManifest.dynamicRoutes as Record<string, unknown>)[
        "/blog/[slug]"
      ];
    }
  });

  it("passes an unpregenerated fallback: false path from afterFiles to fallback rewrites", async () => {
    RoutesManifest.rewrites.afterFiles.push({
      source: "/a",
      destination: "/blog/missing",
      regex: "^/a(?:/)?$",
    });
    RoutesManifest.rewrites.fallback.push({
      source: "/blog/missing",
      destination: "/about",
      regex: "^/blog/missing(?:/)?$",
    });
    Object.assign(PrerenderManifest.dynamicRoutes, {
      "/blog/[slug]": { routeRegex: "^/blog/([^/]+?)(?:/)?$", fallback: false },
    });

    try {
      const result = (await routingHandler(
        createEvent("/a"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/about");
      expect(result.internalEvent.headers["x-invoke-status"]).toBeUndefined();
    } finally {
      RoutesManifest.rewrites.afterFiles.length = 0;
      RoutesManifest.rewrites.fallback.length = 0;
      delete (PrerenderManifest.dynamicRoutes as Record<string, unknown>)[
        "/blog/[slug]"
      ];
    }
  });

  it("rewrites an unresolved fallback: false destination from fallback rewrites to /404", async () => {
    RoutesManifest.rewrites.fallback.push({
      source: "/d",
      destination: "/blog/missing",
      regex: "^/d(?:/)?$",
    });
    Object.assign(PrerenderManifest.dynamicRoutes, {
      "/blog/[slug]": { routeRegex: "^/blog/([^/]+?)(?:/)?$", fallback: false },
    });

    try {
      const result = (await routingHandler(
        createEvent("/d"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/404");
      expect(result.internalEvent.headers["x-invoke-status"]).toBe("404");
      expect(result.isISR).toBe(false);
    } finally {
      RoutesManifest.rewrites.fallback.length = 0;
      delete (PrerenderManifest.dynamicRoutes as Record<string, unknown>)[
        "/blog/[slug]"
      ];
    }
  });

  it("stops afterFiles rewrites at a pregenerated fallback: false path with a trailing slash", async () => {
    RoutesManifest.rewrites.afterFiles.push(
      { source: "/a", destination: "/blog/valid/", regex: "^/a(?:/)?$" },
      {
        source: "/blog/valid",
        destination: "/about",
        regex: "^/blog/valid(?:/)?$",
      },
    );
    Object.assign(PrerenderManifest.dynamicRoutes, {
      "/blog/[slug]": { routeRegex: "^/blog/([^/]+?)(?:/)?$", fallback: false },
    });
    Object.assign(PrerenderManifest.routes, {
      "/blog/valid": {},
    });

    try {
      const result = (await routingHandler(
        createEvent("/a"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/blog/valid/");
      expect(result.isISR).toBe(true);
    } finally {
      RoutesManifest.rewrites.afterFiles.length = 0;
      delete (PrerenderManifest.dynamicRoutes as Record<string, unknown>)[
        "/blog/[slug]"
      ];
      delete (PrerenderManifest.routes as Record<string, unknown>)[
        "/blog/valid"
      ];
    }
  });

  it("stops fallback rewrites at a pregenerated fallback: false path and preserves isISR", async () => {
    RoutesManifest.rewrites.fallback.push(
      { source: "/d", destination: "/blog/valid", regex: "^/d(?:/)?$" },
      {
        source: "/blog/valid",
        destination: "/about",
        regex: "^/blog/valid(?:/)?$",
      },
    );
    Object.assign(PrerenderManifest.dynamicRoutes, {
      "/blog/[slug]": { routeRegex: "^/blog/([^/]+?)(?:/)?$", fallback: false },
    });
    Object.assign(PrerenderManifest.routes, {
      "/blog/valid": {},
    });

    try {
      const result = (await routingHandler(
        createEvent("/d"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/blog/valid");
      expect(result.isISR).toBe(true);
    } finally {
      RoutesManifest.rewrites.fallback.length = 0;
      delete (PrerenderManifest.dynamicRoutes as Record<string, unknown>)[
        "/blog/[slug]"
      ];
      delete (PrerenderManifest.routes as Record<string, unknown>)[
        "/blog/valid"
      ];
    }
  });

  it("skips fallback rewrites when afterFiles lands on a static route", async () => {
    RoutesManifest.rewrites.afterFiles.push({
      source: "/a",
      destination: "/about",
      regex: "^/a(?:/)?$",
    });
    RoutesManifest.rewrites.fallback.push({
      source: "/about",
      destination: "/catalog/new/alpha/a",
      regex: "^/about(?:/)?$",
    });

    try {
      const result = (await routingHandler(
        createEvent("/a"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/about");
    } finally {
      RoutesManifest.rewrites.afterFiles.length = 0;
      RoutesManifest.rewrites.fallback.length = 0;
    }
  });

  it("applies every matching fallback rewrite, in order", async () => {
    RoutesManifest.rewrites.fallback.push(
      { source: "/", destination: "/d", regex: "^/(?:/)?$" },
      {
        source: "/d",
        destination: "/catalog/new/alpha/a",
        regex: "^/d(?:/)?$",
      },
    );

    try {
      const result = (await routingHandler(
        createEvent("/"),
        {},
      )) as RoutingResult;

      expect(result.internalEvent.rawPath).toBe("/catalog/new/alpha/a");
    } finally {
      RoutesManifest.rewrites.fallback.length = 0;
    }
  });

  it.each([
    ["a static route", "/about", "^/about(?:/)?$"],
    ["a dynamic route", "/blog/hello", "^/blog/hello(?:/)?$"],
  ])(
    "stops the fallback rewrites at %s",
    async (_matched, destination, destinationRegex) => {
      RoutesManifest.rewrites.fallback.push(
        { source: "/d", destination, regex: "^/d(?:/)?$" },
        {
          source: destination,
          destination: "/catalog/new/alpha/a",
          regex: destinationRegex,
        },
      );

      try {
        const result = (await routingHandler(
          createEvent("/d"),
          {},
        )) as RoutingResult;

        expect(result.internalEvent.rawPath).toBe(destination);
      } finally {
        RoutesManifest.rewrites.fallback.length = 0;
      }
    },
  );

  it("stops the fallback rewrites at a public file", async () => {
    RoutesManifest.rewrites.fallback.push(
      { source: "/d", destination: "/public.txt", regex: "^/d(?:/)?$" },
      {
        source: "/public.txt",
        destination: "/catalog/new/alpha/a",
        regex: "^/public\\.txt(?:/)?$",
      },
    );
    const assetResult = {
      type: "core",
      statusCode: 200,
      headers: {},
      body: new ReadableStream(),
      isBase64Encoded: false,
    };

    try {
      const result = await routingHandler(createEvent("/d"), {
        assetResolver: {
          name: "test",
          maybeGetAssetResult: async (event: InternalEvent) =>
            event.rawPath === "/public.txt" ? assetResult : undefined,
        },
      });

      expect(result).toBe(assetResult);
    } finally {
      RoutesManifest.rewrites.fallback.length = 0;
    }
  });

  describe("locale", () => {
    const preferences = {
      headers: { "accept-language": "fr" },
      cookies: { NEXT_LOCALE: "fr" },
    };

    beforeEach(() => {
      NextConfig.i18n = { defaultLocale: "en", locales: ["en", "fr", "nl"] };
    });

    afterEach(() => {
      NextConfig.i18n = undefined;
    });

    it.each([
      ["/about", "en"],
      ["/nl/about", "nl"],
    ])(
      "ignores the visitor preferences for %s",
      async (rawPath, expectedLocale) => {
        const result = (await routingHandler(
          { ...createEvent(rawPath), ...preferences },
          {},
        )) as RoutingResult;

        expect(result.locale).toBe(expectedLocale);
      },
    );

    it.each([
      ["/nl/about", "/fr/admin", "fr"],
      ["/nl/about", "/admin", "nl"],
      ["/about", "/admin", "en"],
      ["/_next/data/build-id/nl/about.json", "/admin", "nl"],
    ])(
      "uses the locale of the rewritten path, then of the requested path, for %s rewritten to %s",
      async (rawPath, rewrittenPath, expectedLocale) => {
        handleMiddleware.mockImplementation(async (event: InternalEvent) => ({
          ...event,
          rawPath: rewrittenPath,
          url: `https://on${rewrittenPath}`,
        }));

        const result = (await routingHandler(
          { ...createEvent(rawPath), ...preferences },
          {},
        )) as RoutingResult;

        expect(result.internalEvent.rawPath).toBe(rewrittenPath);
        expect(result.locale).toBe(expectedLocale);
      },
    );

    it.each([
      ["/_next/data/build-id/nl/about.json", "nl"],
      ["/about", "en"],
    ])(
      "uses the page locale for %s on middleware error",
      async (path, locale) => {
        handleMiddleware.mockRejectedValue(new Error("middleware error"));

        const result = (await routingHandler(
          { ...createEvent(path), ...preferences },
          {},
        )) as RoutingResult;

        expect(result.internalEvent.rawPath).toBe("/500");
        expect(result.locale).toBe(locale);
      },
    );
  });
});

describe("splitRoutingHeaders", () => {
  it("does not let a next.config header overwrite the request header of the same name", () => {
    const { requestHeaders, responseHeaders } = splitRoutingHeaders({
      "content-security-policy": "script-src 'nonce-abc' 'strict-dynamic'",
      "x-opennext-next-config-response-content-security-policy":
        "frame-ancestors 'none'",
    });

    expect(responseHeaders).toEqual({
      "content-security-policy": "frame-ancestors 'none'",
    });
    expect(requestHeaders).toEqual({
      "content-security-policy": "script-src 'nonce-abc' 'strict-dynamic'",
    });
  });

  it("copies a middleware response header onto the request headers", () => {
    const { requestHeaders, responseHeaders } = splitRoutingHeaders({
      "x-foo": "from the client",
      "x-middleware-response-x-foo": "from the middleware",
    });

    expect(responseHeaders).toEqual({ "x-foo": "from the middleware" });
    expect(requestHeaders).toEqual({ "x-foo": "from the middleware" });
  });

  it("gives the response the next.config value and the request the middleware value when both are set", () => {
    const { requestHeaders, responseHeaders } = splitRoutingHeaders({
      "x-opennext-next-config-response-x-foo": "next.config",
      "x-middleware-response-x-foo": "middleware",
    });

    expect(responseHeaders).toEqual({ "x-foo": "next.config" });
    expect(requestHeaders).toEqual({ "x-foo": "middleware" });
  });

  it("keeps headers without a prefix on the request only", () => {
    const { requestHeaders, responseHeaders } = splitRoutingHeaders({
      "content-type": "text/html",
    });

    expect(responseHeaders).toEqual({});
    expect(requestHeaders).toEqual({ "content-type": "text/html" });
  });

  it("does not modify the event headers", () => {
    const eventHeaders: Record<string, string | string[]> = {
      "x-foo": "from the client",
      "x-middleware-response-x-foo": "middleware",
      "x-opennext-next-config-response-x-bar": "next.config",
    };

    splitRoutingHeaders(eventHeaders);

    expect(eventHeaders).toEqual({
      "x-foo": "from the client",
      "x-middleware-response-x-foo": "middleware",
      "x-opennext-next-config-response-x-bar": "next.config",
    });
  });
});
