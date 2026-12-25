import { Writable } from "node:stream";

import { HtmlPages } from "@opennextjs/aws/adapters/config/index.js";
import {
  handleNoFallbackError,
  openNextHandler,
} from "@opennextjs/aws/core/requestHandler.js";
import routingHandler from "@opennextjs/aws/core/routingHandler.js";
import type { RoutingResult } from "@opennextjs/aws/types/open-next.js";
import { vi } from "vitest";

const { requestHandler, nextHandler, getRouteMatchMetadata } = vi.hoisted(
  () => {
    const nextHandler = vi.fn();
    return {
      nextHandler,
      requestHandler: vi.fn(
        (_metadata: Record<string, unknown>) => nextHandler,
      ),
      getRouteMatchMetadata: vi.fn(),
    };
  },
);

vi.mock("@opennextjs/aws/core/util.js", () => ({
  requestHandler,
  setNextjsPrebundledReact: vi.fn(),
}));

vi.mock("@opennextjs/aws/core/routeMatchMetadata.js", () => ({
  getRouteMatchMetadata,
}));

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  NEXT_DIR: "/var/task/.next",
  NextConfig: {},
  PrerenderManifest: {},
  HtmlPages: [],
  BuildId: "build-id",
  AppPathRoutesManifest: {},
  AppPathsManifest: {},
  PagesManifest: {
    "/decode/[...rest]": "pages/decode/[...rest].js",
  },
  RoutesManifest: {
    routes: {
      dynamic: [{ page: "/decode/[...rest]", regex: "^/decode/(.+?)(?:/)?$" }],
    },
  },
}));

// The routing reads manifests which are not needed by these tests.
vi.mock("@opennextjs/aws/core/routingHandler.js", () => ({
  default: vi.fn(),
  INTERNAL_EVENT_REQUEST_ID: "x-opennext-request-id",
  INTERNAL_HEADER_INITIAL_URL: "x-opennext-initial-url",
  INTERNAL_HEADER_RESOLVED_ROUTES: "x-opennext-resolved-routes",
  INTERNAL_HEADER_REWRITE_STATUS_CODE: "x-opennext-rewrite-status-code",
  MIDDLEWARE_HEADER_PREFIX: "x-middleware-response-",
  MIDDLEWARE_HEADER_PREFIX_LEN: "x-middleware-response-".length,
  NEXT_CONFIG_HEADER_PREFIX: "x-opennext-next-config-response-",
  NEXT_CONFIG_HEADER_PREFIX_LEN: "x-opennext-next-config-response-".length,
  // Minimal version of the real split, which is tested in `routingHandler.test.ts`.
  splitRoutingHeaders: (headers: Record<string, string>) => {
    const prefix = "x-opennext-next-config-response-";
    const requestHeaders: Record<string, string> = {};
    const responseHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (key.startsWith(prefix)) {
        responseHeaders[key.slice(prefix.length)] = value;
      } else {
        requestHeaders[key] = value;
      }
    }
    return { requestHeaders, responseHeaders };
  },
}));

class NoFallbackError extends Error {}

const routingResult: RoutingResult = {
  internalEvent: {
    type: "core",
    method: "GET",
    rawPath: "/foo/bar",
    url: "https://example.com/foo/bar",
    headers: {},
    query: {},
    cookies: {},
    remoteAddress: "::1",
  },
  isExternalRewrite: false,
  origin: false,
  isISR: false,
  initialURL: "https://example.com/foo/bar",
  resolvedRoutes: [
    { route: "/[slug]/[id]", type: "app" },
    { route: "/[slug]/[...rest]", type: "app" },
    { route: "/[...rest]", type: "app" },
  ],
};

// The first route captures only `x`; the catch-all would also decode `%ZZ`.
const malformedRoutingResult: RoutingResult = {
  ...routingResult,
  initialURL: "https://example.com/decode/%ZZ/x",
  internalEvent: {
    ...routingResult.internalEvent,
    rawPath: "/decode/%ZZ/x",
    url: "https://example.com/decode/%ZZ/x",
  },
  resolvedRoutes: [
    { route: "/decode/%ZZ/[id]", type: "page" },
    { route: "/decode/[...rest]", type: "page" },
  ],
};

const retryLimitRoutingResult: RoutingResult = {
  ...routingResult,
  initialURL: "https://example.com/retry/a/b/c/d/e",
  internalEvent: {
    ...routingResult.internalEvent,
    rawPath: "/retry/a/b/c/d/e",
    url: "https://example.com/retry/a/b/c/d/e",
  },
  resolvedRoutes: [
    { route: "/retry/[a]/b/c/d/e", type: "page" },
    { route: "/retry/[a]/[b]/c/d/e", type: "page" },
    { route: "/retry/[a]/[b]/[c]/d/e", type: "page" },
    { route: "/retry/[a]/[b]/[c]/[d]/e", type: "page" },
    { route: "/retry/[a]/[b]/[c]/[d]/[e]", type: "page" },
    { route: "/retry/[a]/[...rest]", type: "page" },
    { route: "/retry/[...rest]", type: "page" },
  ],
};

const req = {} as any;
const res = {} as any;

describe("handleNoFallbackError", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requestHandler.mockReset().mockReturnValue(nextHandler);
    nextHandler.mockReset();
    getRouteMatchMetadata.mockReset().mockReturnValue({ match: undefined });
    vi.stubGlobal("nextVersion", "16.4.0");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("selects the next route with match metadata on Next.js 16.4.0", async () => {
    const match = {
      definition: { pathname: "/[slug]/[...rest]" },
      params: { slug: "foo", rest: ["bar"] },
    };
    getRouteMatchMetadata.mockReturnValue({ match });

    await handleNoFallbackError(req, res, routingResult, {
      invokePath: "/foo/bar",
    });

    expect(getRouteMatchMetadata).toHaveBeenCalledOnce();
    expect(getRouteMatchMetadata).toHaveBeenCalledWith(
      "/[slug]/[...rest]",
      "/foo/bar",
    );
    expect(requestHandler).toHaveBeenCalledOnce();
    expect(requestHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        invokeOutput: "/[slug]/[...rest]",
        invokePath: "/foo/bar",
        match,
      }),
    );
    expect(nextHandler).toHaveBeenCalledWith(req, res);
  });

  it("overrides the stale match of the previous attempt", async () => {
    const match = { definition: { pathname: "/[slug]/[...rest]" } };
    getRouteMatchMetadata.mockReturnValue({ match });
    await handleNoFallbackError(req, res, routingResult, {
      match: { definition: { pathname: "/[slug]/[id]" } },
    });
    expect(requestHandler.mock.calls[0][0]).toMatchObject({ match });

    requestHandler.mockClear();
    getRouteMatchMetadata.mockReturnValue({ match: undefined });
    await handleNoFallbackError(req, res, routingResult, {
      match: { definition: { pathname: "/[slug]/[id]" } },
    });
    const metadata = requestHandler.mock.calls[0][0] as Record<string, unknown>;
    expect(metadata).toHaveProperty("match", undefined);
  });

  it("retries the following route after another NoFallbackError", async () => {
    nextHandler.mockRejectedValueOnce(new NoFallbackError());
    await handleNoFallbackError(req, res, routingResult, {});

    expect(requestHandler).toHaveBeenCalledTimes(2);
    expect(requestHandler.mock.calls[1][0]).toMatchObject({
      invokeOutput: "/[...rest]",
    });
  });

  it("renders the 404 page when no route is left", async () => {
    nextHandler.mockRejectedValueOnce(new NoFallbackError());
    nextHandler.mockRejectedValueOnce(new NoFallbackError());
    await handleNoFallbackError(req, res, routingResult, {});

    expect(requestHandler).toHaveBeenCalledTimes(3);
    expect(requestHandler.mock.calls[2][0]).toMatchObject({
      invokePath: "/404",
      invokeStatus: 404,
    });
  });

  it("allows the sixth matching route", async () => {
    // The initial attempt has already failed; reject the next four candidates.
    for (let attempt = 0; attempt < 4; attempt++) {
      nextHandler.mockRejectedValueOnce(new NoFallbackError());
    }

    await handleNoFallbackError(req, res, retryLimitRoutingResult, {});

    expect(requestHandler).toHaveBeenCalledTimes(5);
    expect(
      requestHandler.mock.calls.map(([metadata]) => metadata.invokeOutput),
    ).toEqual(
      retryLimitRoutingResult.resolvedRoutes
        .slice(1, 6)
        .map(({ route }) => route),
    );
    expect(getRouteMatchMetadata).toHaveBeenCalledTimes(5);
    expect(nextHandler).toHaveBeenCalledTimes(5);
  });

  it("renders 404 when five candidates are exhausted", async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      nextHandler.mockRejectedValueOnce(new NoFallbackError());
    }

    await handleNoFallbackError(
      req,
      res,
      {
        ...retryLimitRoutingResult,
        resolvedRoutes: retryLimitRoutingResult.resolvedRoutes.slice(0, 5),
      },
      {},
    );

    expect(requestHandler).toHaveBeenCalledTimes(5);
    expect(requestHandler).toHaveBeenNthCalledWith(5, {
      invokePath: "/404",
      invokeStatus: 404,
      middlewareInvoke: false,
    });
    expect(getRouteMatchMetadata).toHaveBeenCalledTimes(4);
  });

  it("stops before a seventh candidate", async () => {
    requestHandler.mockImplementation((metadata) =>
      metadata.invokeStatus ? vi.fn() : nextHandler,
    );
    nextHandler.mockRejectedValue(new NoFallbackError());

    await handleNoFallbackError(req, res, retryLimitRoutingResult, {});

    expect(requestHandler).toHaveBeenCalledTimes(6);
    expect(
      requestHandler.mock.calls
        .slice(0, 5)
        .map(([metadata]) => metadata.invokeOutput),
    ).toEqual(
      retryLimitRoutingResult.resolvedRoutes
        .slice(1, 6)
        .map(({ route }) => route),
    );
    expect(requestHandler).toHaveBeenNthCalledWith(6, {
      invokePath: "/500",
      invokeStatus: 500,
      middlewareInvoke: false,
    });
    expect(getRouteMatchMetadata).toHaveBeenCalledTimes(5);
  });

  it("renders a 400 with fresh metadata when fallback parameter decoding fails", async () => {
    const actual = await vi.importActual<
      typeof import("@opennextjs/aws/core/routeMatchMetadata.js")
    >("@opennextjs/aws/core/routeMatchMetadata.js");
    getRouteMatchMetadata.mockImplementation(actual.getRouteMatchMetadata);

    await handleNoFallbackError(req, res, malformedRoutingResult, {
      invokePath: malformedRoutingResult.internalEvent.rawPath,
      match: { definition: { pathname: "/decode/%ZZ/[id]" } },
    });

    expect(getRouteMatchMetadata).toHaveBeenCalledOnce();
    expect(requestHandler).toHaveBeenCalledOnce();
    expect(requestHandler).toHaveBeenCalledWith({
      invokePath: "/400",
      invokeStatus: 400,
      middlewareInvoke: false,
    });
    expect(nextHandler).toHaveBeenCalledOnce();
    const [errorReq, errorRes] = nextHandler.mock.calls[0];
    expect(errorReq).not.toBe(req);
    expect(errorReq.url).toBe("/400");
    expect(errorRes).toBe(res);
  });

  it("renders the 500 page when match generation fails unexpectedly", async () => {
    getRouteMatchMetadata.mockImplementation(() => {
      throw new Error("Failed to read route metadata");
    });
    await handleNoFallbackError(req, res, routingResult, {});

    expect(requestHandler).toHaveBeenCalledOnce();
    expect(requestHandler.mock.calls[0][0]).toMatchObject({
      invokePath: "/500",
      invokeStatus: 500,
    });
  });

  it("keeps a URIError from the Next.js handler on the 500 path", async () => {
    nextHandler.mockRejectedValueOnce(new URIError("Application URI failure"));

    await handleNoFallbackError(req, res, routingResult, {});

    expect(requestHandler).toHaveBeenCalledTimes(2);
    expect(requestHandler).toHaveBeenNthCalledWith(2, {
      invokePath: "/500",
      invokeStatus: 500,
      middlewareInvoke: false,
    });
  });

  it("falls back to a 500 response if the bad request page fails to render", async () => {
    getRouteMatchMetadata.mockImplementation(() => {
      throw new URIError("URI malformed");
    });
    nextHandler.mockRejectedValueOnce(new Error("Error page failed"));
    const errorRes = {
      statusCode: 200,
      setHeader: vi.fn(),
      end: vi.fn(),
    } as any;

    await handleNoFallbackError(req, errorRes, malformedRoutingResult, {});

    expect(requestHandler).toHaveBeenCalledOnce();
    expect(requestHandler.mock.calls[0][0]).toMatchObject({
      invokeStatus: 400,
    });
    expect(errorRes.statusCode).toBe(500);
    expect(errorRes.setHeader).toHaveBeenCalledWith(
      "Content-Type",
      "application/json",
    );
    expect(errorRes.end).toHaveBeenCalledOnce();
    expect(JSON.parse(errorRes.end.mock.calls[0][0])).toMatchObject({
      message: "Server failed to respond.",
    });
  });

  describe.each(["15.5.27", "16.3.8"])("Next.js %s", (version) => {
    beforeEach(() => {
      vi.stubGlobal("nextVersion", version);
    });

    it("still allows the fifth matching route", async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        nextHandler.mockRejectedValueOnce(new NoFallbackError());
      }

      await handleNoFallbackError(req, res, retryLimitRoutingResult, {});

      expect(requestHandler).toHaveBeenCalledTimes(4);
      expect(requestHandler.mock.calls[3][0]).toMatchObject({
        invokeOutput: "/retry/[a]/[b]/[c]/[d]/[e]",
      });
      expect(getRouteMatchMetadata).not.toHaveBeenCalled();
    });

    it("allows the sixth matching route", async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        nextHandler.mockRejectedValueOnce(new NoFallbackError());
      }

      await handleNoFallbackError(req, res, retryLimitRoutingResult, {});

      expect(requestHandler).toHaveBeenCalledTimes(5);
      expect(requestHandler.mock.calls[4][0]).toMatchObject({
        invokeOutput: "/retry/[a]/[...rest]",
      });
      expect(nextHandler).toHaveBeenCalledTimes(5);
      expect(getRouteMatchMetadata).not.toHaveBeenCalled();
    });

    it("renders 404 when five candidates are exhausted", async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        nextHandler.mockRejectedValueOnce(new NoFallbackError());
      }

      await handleNoFallbackError(
        req,
        res,
        {
          ...retryLimitRoutingResult,
          resolvedRoutes: retryLimitRoutingResult.resolvedRoutes.slice(0, 5),
        },
        {},
      );

      expect(requestHandler).toHaveBeenCalledTimes(5);
      expect(requestHandler).toHaveBeenNthCalledWith(5, {
        invokePath: "/404",
        invokeStatus: 404,
        middlewareInvoke: false,
      });
      expect(getRouteMatchMetadata).not.toHaveBeenCalled();
    });

    it("stops before a seventh candidate", async () => {
      requestHandler.mockImplementation((metadata) =>
        metadata.invokeStatus ? vi.fn() : nextHandler,
      );
      nextHandler.mockRejectedValue(new NoFallbackError());

      await handleNoFallbackError(req, res, retryLimitRoutingResult, {});

      expect(requestHandler).toHaveBeenCalledTimes(6);
      expect(requestHandler).toHaveBeenNthCalledWith(6, {
        invokePath: "/500",
        invokeStatus: 500,
        middlewareInvoke: false,
      });
      expect(getRouteMatchMetadata).not.toHaveBeenCalled();
    });

    it("preserves existing metadata across retries without generating a match", async () => {
      const match = { definition: { pathname: "/[slug]/[id]" } };
      const metadata = {
        invokePath: "/foo/bar",
        invokeQuery: { search: "a+b" },
        match,
      };
      nextHandler.mockRejectedValueOnce(new NoFallbackError());

      await handleNoFallbackError(req, res, routingResult, metadata);

      expect(getRouteMatchMetadata).not.toHaveBeenCalled();
      expect(requestHandler).toHaveBeenCalledTimes(2);
      expect(requestHandler).toHaveBeenNthCalledWith(1, {
        ...routingResult,
        invokeOutput: "/[slug]/[...rest]",
        ...metadata,
      });
      expect(requestHandler).toHaveBeenNthCalledWith(2, {
        ...routingResult,
        invokeOutput: "/[...rest]",
        ...metadata,
      });
      for (const [actualMetadata] of requestHandler.mock.calls) {
        expect(actualMetadata.match).toBe(match);
      }
      expect(nextHandler).toHaveBeenCalledTimes(2);
      expect(nextHandler).toHaveBeenCalledWith(req, res);
    });

    it("does not introduce a match property when none was supplied", async () => {
      await handleNoFallbackError(req, res, routingResult, {});

      expect(getRouteMatchMetadata).not.toHaveBeenCalled();
      expect(requestHandler).toHaveBeenCalledOnce();
      expect(requestHandler.mock.calls[0][0]).not.toHaveProperty("match");
      expect(nextHandler).toHaveBeenCalledWith(req, res);
    });

    it("leaves malformed fallback parameter decoding to Next.js", async () => {
      const actual = await vi.importActual<
        typeof import("@opennextjs/aws/core/routeMatchMetadata.js")
      >("@opennextjs/aws/core/routeMatchMetadata.js");
      const rawPath = malformedRoutingResult.internalEvent.rawPath;
      expect(() =>
        actual.getRouteMatchMetadata("/decode/[...rest]", rawPath),
      ).toThrow(URIError);
      getRouteMatchMetadata.mockImplementation(actual.getRouteMatchMetadata);

      await handleNoFallbackError(req, res, malformedRoutingResult, {
        invokePath: rawPath,
      });

      expect(getRouteMatchMetadata).not.toHaveBeenCalled();
      expect(requestHandler).toHaveBeenCalledOnce();
      expect(requestHandler).toHaveBeenCalledWith({
        ...malformedRoutingResult,
        invokeOutput: "/decode/[...rest]",
        invokePath: rawPath,
      });
      expect(nextHandler).toHaveBeenCalledWith(req, res);
    });
  });
});

describe("openNextHandler request context", () => {
  beforeEach(() => {
    vi.stubGlobal("openNextConfig", {});
    vi.stubGlobal("__next_route_preloader", async () => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(routingHandler).mockReset();
    nextHandler.mockReset();
  });

  it.each([
    ["route", "/download/[id]", true],
    ["page", "/api/reports/[id]", true],
    ["app", "/api/status", false],
    ["page", "/account", false],
  ] as const)(
    "applies the dynamic default exception by resolved route kind (%s %s)",
    async (type, route, isApi) => {
      const configured = "public, s-maxage=600";
      const explicit =
        "private, no-cache, no-store, max-age=0, must-revalidate";
      vi.mocked(routingHandler).mockResolvedValue({
        ...routingResult,
        internalEvent: {
          ...routingResult.internalEvent,
          headers: {
            "x-opennext-next-config-response-cache-control": configured,
          },
        },
        resolvedRoutes: [{ type, route }],
      });
      nextHandler.mockImplementation((_req, res) => {
        res.setHeader("Cache-Control", explicit);
        res.end();
      });
      const result = await openNextHandler(routingResult.internalEvent);
      expect(result.headers["cache-control"]).toBe(
        isApi ? explicit : configured,
      );
    },
  );

  it.each([
    ["HTML", "private, no-store"],
    ["HIT", "no-cache, s-maxage=60"],
    ["STALE", "private, s-maxage=60"],
  ])(
    "preserves Cache-Control on the final %s response",
    async (kind, policy) => {
      const path = routingResult.internalEvent.rawPath;
      vi.stubGlobal("queue", { send: vi.fn().mockResolvedValue(undefined) });
      if (kind === "HTML") HtmlPages.push(path);
      try {
        vi.mocked(routingHandler).mockResolvedValue({
          ...routingResult,
          internalEvent: {
            ...routingResult.internalEvent,
            headers: {
              "x-opennext-next-config-response-cache-control":
                "public, s-maxage=300",
            },
          },
        });
        nextHandler.mockImplementation((_req, res) => {
          if (kind !== "HTML") {
            globalThis.__openNextAls.getStore().lastModified = Date.now();
            res.setHeader("x-nextjs-cache", kind);
          }
          res.setHeader("Cache-Control", policy);
          res.end();
        });
        const result = await openNextHandler(routingResult.internalEvent);
        expect(result.headers["cache-control"]).toBe(policy);
      } finally {
        if (kind === "HTML") HtmlPages.pop();
      }
    },
  );

  describe("Cache-Control of a static HTML page", () => {
    const configured = "public, s-maxage=60";
    const path = routingResult.internalEvent.rawPath;

    beforeEach(() => {
      HtmlPages.push(path);
      nextHandler.mockImplementation((_req, res) => {
        res.setHeader("Content-Type", "text/html");
        res.end("<html></html>");
      });
    });

    afterEach(() => {
      HtmlPages.pop();
    });

    /**
     * Runs `openNextHandler` with a stream creator.
     *
     * @returns The headers written to the stream
     */
    async function getStreamedHeaders() {
      const writeHeaders = vi.fn(
        (_prelude: { headers: Record<string, string> }) =>
          new Writable({ write: (_chunk, _encoding, callback) => callback() }),
      );
      await openNextHandler(routingResult.internalEvent, {
        streamCreator: { writeHeaders },
      });
      expect(writeHeaders).toHaveBeenCalledOnce();
      return writeHeaders.mock.calls[0][0].headers;
    }

    it.each([
      ["buffered", "middleware", configured],
      ["buffered", "handler", configured],
      ["buffered", "middleware", undefined],
      ["streamed", "middleware", configured],
      ["streamed", "handler", configured],
      ["streamed", "middleware", undefined],
    ] as const)(
      "uses the one-year policy only without a user value (%s, %s priority, %s)",
      async (mode, priority, value) => {
        vi.stubGlobal("openNextConfig", {
          dangerous: { headersAndCookiesPriority: () => priority },
        });
        vi.mocked(routingHandler).mockResolvedValue({
          ...routingResult,
          internalEvent: {
            ...routingResult.internalEvent,
            headers: value
              ? { "x-opennext-next-config-response-cache-control": value }
              : {},
          },
        });

        const headers =
          mode === "streamed"
            ? await getStreamedHeaders()
            : (await openNextHandler(routingResult.internalEvent)).headers;

        expect(headers["cache-control"]).toBe(
          value ?? "public, max-age=0, s-maxage=31536000, must-revalidate",
        );
      },
    );

    it("keeps the value of a streamed middleware response", async () => {
      vi.mocked(routingHandler).mockResolvedValue({
        type: "core",
        statusCode: 200,
        headers: { "cache-control": configured },
        body: new Response("from the middleware").body as ReadableStream,
        isBase64Encoded: false,
      });

      const headers = await getStreamedHeaders();

      expect(headers["cache-control"]).toBe(configured);
      expect(nextHandler).not.toHaveBeenCalled();
    });
  });

  /**
   * Runs `openNextHandler` and returns the request context seen by Next.js.
   *
   * @param cookie The `cookie` request header, none when undefined
   * @returns The request context when Next.js handles the request
   */
  async function getRequestContext(cookie?: string) {
    const internalEvent = {
      ...routingResult.internalEvent,
      headers: cookie === undefined ? {} : { cookie },
    };
    vi.mocked(routingHandler).mockResolvedValue({
      ...routingResult,
      internalEvent,
    });
    let context: Record<string, unknown> | undefined;
    nextHandler.mockImplementation((_req, res) => {
      context = { ...globalThis.__openNextAls.getStore() };
      res.end();
    });

    await openNextHandler(internalEvent);

    return context;
  }

  it.each([
    [undefined, false],
    ["session=1", false],
    ["session=1; __prerender_bypass=abc", true],
    ["__next_preview_data=abc", true],
  ])(
    "sets keepsNoStoreCacheControl from the cookie header on a page (%s)",
    async (cookie, expected) => {
      const context = await getRequestContext(cookie);

      expect(context?.keepsNoStoreCacheControl).toBe(expected);
      expect(context?.mergeHeadersPriority).toBe("middleware");
    },
  );
});
