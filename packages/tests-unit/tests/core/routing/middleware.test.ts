import { handleMiddleware } from "@opennextjs/aws/core/routing/middleware.js";
import { convertFromQueryString } from "@opennextjs/aws/core/routing/util.js";
import type { InternalEvent } from "@opennextjs/aws/types/open-next.js";
import { toReadableStream } from "@opennextjs/aws/utils/stream.js";
import { NextResponse } from "next/server.js";
import { vi } from "vitest";

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  NextConfig: {},
  MiddlewareManifest: {
    sortedMiddleware: ["/"],
    middleware: {
      "/": {
        files: [
          "prerender-manifest.js",
          "server/edge-runtime-webpack.js",
          "server/middleware.js",
        ],
        name: "middleware",
        page: "/",
        matchers: [
          {
            regexp:
              "^(?:\\/(_next\\/data\\/[^/]{1,}))?(?:\\/((?!_next|favicon.ico|match|static|fonts|api\\/auth|og).*))(.json)?[\\/#\\?]?$",
            originalSource:
              "/((?!_next|favicon.ico|match|static|fonts|api/auth|og).*)",
          },
        ],
        wasm: [],
        assets: [],
      },
    },
    functions: {},
    version: 2,
  },
  FunctionsConfigManifest: undefined,
  PrerenderManifest: {
    preview: {
      previewModeId: "preview",
    },
  },
}));

vi.mock("@opennextjs/aws/core/routing/i18n/index.js", () => ({
  localizePath: (event: InternalEvent) => event.rawPath,
}));

const middleware = vi.fn();
const middlewareLoader = vi.fn().mockResolvedValue({
  default: middleware,
});

type PartialEvent = Partial<
  Omit<InternalEvent, "body" | "rawPath" | "query">
> & { body?: string };

function createEvent(event: PartialEvent): InternalEvent {
  const url = event.url ?? "https://on/";
  const { pathname, search } = new URL(url);
  return {
    type: "core",
    method: event.method ?? "GET",
    rawPath: pathname,
    url,
    body: Buffer.from(event.body ?? ""),
    headers: event.headers ?? {},
    query: convertFromQueryString(search.slice(1)),
    cookies: event.cookies ?? {},
    remoteAddress: event.remoteAddress ?? "::1",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

/**
 * Ideally these tests would be broken up and tests smaller parts of the middleware rather than the entire function.
 */
describe("handleMiddleware", () => {
  it("should bypass middleware for internal requests", async () => {
    const event = createEvent({
      headers: {
        "x-isr": "1",
        "x-prerender-revalidate": "preview",
      },
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).not.toHaveBeenCalled();
    expect(result).toEqual(event);
  });

  it("should not bypass middleware for request with an incorrect x-prerender-revalidate", async () => {
    const event = createEvent({
      headers: {
        "x-isr": "1",
        "x-prerender-revalidate": "incorrect",
      },
    });
    middleware.mockResolvedValue({
      status: 302,
      headers: new Headers({
        location: "/redirect",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result.statusCode).toEqual(302);
    expect(result.headers.location).toEqual("/redirect");
  });

  it("should not bypass middleware if there is no x-prerender-revalidate", async () => {
    const event = createEvent({
      headers: {
        "x-isr": "1",
      },
    });
    middleware.mockResolvedValue({
      status: 302,
      headers: new Headers({
        location: "/redirect",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result.statusCode).toEqual(302);
    expect(result.headers.location).toEqual("/redirect");
  });

  it("should invoke middleware with redirect", async () => {
    const event = createEvent({});
    middleware.mockResolvedValue({
      status: 302,
      headers: new Headers({
        location: "/redirect",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result.statusCode).toEqual(302);
    expect(result.headers.location).toEqual("/redirect");
  });

  it("should invoke middleware with external redirect", async () => {
    const event = createEvent({});
    middleware.mockResolvedValue({
      status: 302,
      headers: new Headers({
        location: "http://external/redirect",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result.statusCode).toEqual(302);
    expect(result.headers.location).toEqual("http://external/redirect");
  });

  it("should invoke middleware with rewrite", async () => {
    const event = createEvent({
      headers: {
        host: "localhost",
      },
    });
    middleware.mockResolvedValue({
      headers: new Headers({
        "x-middleware-rewrite": "http://localhost/rewrite",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result).toEqual({
      ...event,
      rawPath: "/rewrite",
      url: "http://localhost/rewrite",
      responseHeaders: {},
      isExternalRewrite: false,
    });
  });

  it("should invoke middleware with rewrite with __nextDataReq", async () => {
    const event = createEvent({
      url: "https://on/rewrite?__nextDataReq=1&key=value",
      headers: {
        host: "localhost",
      },
    });
    middleware.mockResolvedValue({
      headers: new Headers({
        "x-middleware-rewrite": "http://localhost/rewrite?newKey=value",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result).toEqual({
      ...event,
      rawPath: "/rewrite",
      url: "http://localhost/rewrite?newKey=value",
      responseHeaders: {},
      query: {
        __nextDataReq: "1",
        newKey: "value",
      },
      isExternalRewrite: false,
    });
  });

  it("should invoke middleware with external rewrite", async () => {
    const event = createEvent({
      headers: {
        host: "localhost",
      },
    });
    middleware.mockResolvedValue({
      headers: new Headers({
        "x-middleware-rewrite": "http://external/rewrite",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result).toEqual({
      ...event,
      rawPath: "/rewrite",
      url: "http://external/rewrite",
      responseHeaders: {},
      isExternalRewrite: true,
    });
  });

  it("should keep the status of a NextResponse.next() response", async () => {
    middleware.mockResolvedValue(NextResponse.next({ status: 404 }));

    const result = await handleMiddleware(
      createEvent({ url: "https://on/missing" }),
      "",
      middlewareLoader,
    );

    expect(result).not.toHaveProperty("statusCode");
    expect(result.rewriteStatusCode).toEqual(404);
  });

  it("should not set a status for a NextResponse.next() response with the default status", async () => {
    middleware.mockResolvedValue(NextResponse.next());

    const result = await handleMiddleware(
      createEvent({}),
      "",
      middlewareLoader,
    );

    expect(result.rewriteStatusCode).toBeUndefined();
  });

  it("should keep the status of a rewrite", async () => {
    middleware.mockResolvedValue(
      NextResponse.rewrite("http://localhost/rewrite", { status: 403 }),
    );

    const result = await handleMiddleware(
      createEvent({ headers: { host: "localhost" } }),
      "",
      middlewareLoader,
    );

    expect(result.rawPath).toEqual("/rewrite");
    expect(result.rewriteStatusCode).toEqual(403);
  });

  it("should not set a status for a rewrite with the default status", async () => {
    middleware.mockResolvedValue(
      NextResponse.rewrite("http://localhost/rewrite"),
    );

    const result = await handleMiddleware(
      createEvent({ headers: { host: "localhost" } }),
      "",
      middlewareLoader,
    );

    expect(result.rawPath).toEqual("/rewrite");
    expect(result.rewriteStatusCode).toBeUndefined();
  });

  it("should not set a status for an external rewrite", async () => {
    middleware.mockResolvedValue(
      NextResponse.rewrite("http://external/rewrite", { status: 403 }),
    );

    const result = await handleMiddleware(
      createEvent({ headers: { host: "localhost" } }),
      "",
      middlewareLoader,
    );

    expect(result.isExternalRewrite).toBe(true);
    expect(result.rewriteStatusCode).toBeUndefined();
  });

  it("should redirect for a NextResponse.next() response with a redirect status and a location", async () => {
    middleware.mockResolvedValue(
      NextResponse.next({
        status: 307,
        headers: { location: "https://on/redirect" },
      }),
    );

    const result = await handleMiddleware(
      createEvent({}),
      "",
      middlewareLoader,
    );

    expect(result.statusCode).toEqual(307);
    expect(result.headers.location).toEqual("/redirect");
    expect(result.headers).not.toHaveProperty("x-middleware-next");
  });

  it("should redirect for an internal rewrite with a redirect status and a location", async () => {
    middleware.mockResolvedValue(
      NextResponse.rewrite("http://localhost/rewrite", {
        status: 308,
        headers: { location: "http://localhost/redirect" },
      }),
    );

    const result = await handleMiddleware(
      createEvent({
        url: "http://localhost/",
        headers: { host: "localhost" },
      }),
      "",
      middlewareLoader,
    );

    expect(result.statusCode).toEqual(308);
    expect(result.headers.location).toEqual("/redirect");
    expect(result.headers).not.toHaveProperty("x-middleware-rewrite");
  });

  it("should proxy an external rewrite with a redirect status and a location", async () => {
    middleware.mockResolvedValue(
      NextResponse.rewrite("http://external/rewrite", {
        status: 307,
        headers: { location: "http://localhost/redirect" },
      }),
    );

    const result = await handleMiddleware(
      createEvent({ headers: { host: "localhost" } }),
      "",
      middlewareLoader,
    );

    expect(result).not.toHaveProperty("statusCode");
    expect(result.isExternalRewrite).toBe(true);
  });

  it("should not redirect for a NextResponse.next() response with a location and a non-redirect status", async () => {
    middleware.mockResolvedValue(
      NextResponse.next({
        status: 201,
        headers: { location: "https://on/redirect" },
      }),
    );

    const result = await handleMiddleware(
      createEvent({}),
      "",
      middlewareLoader,
    );

    expect(result).not.toHaveProperty("statusCode");
    expect(result.rewriteStatusCode).toEqual(201);
  });

  it("should map x-middleware-request- headers as request headers", async () => {
    const event = createEvent({});
    middleware.mockResolvedValue({
      headers: new Headers({
        "x-middleware-request-custom-header": "value",
        "x-middleware-next": "1",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result).toEqual({
      ...event,
      headers: {
        "custom-header": "value",
      },
      responseHeaders: {},
      isExternalRewrite: false,
    });
  });

  it("should remove the request headers deleted by the middleware", async () => {
    const event = createEvent({
      headers: {
        host: "localhost",
        "x-kept": "kept",
        "x-updated": "old",
        "x-deleted": "deleted",
      },
    });
    middleware.mockResolvedValue({
      headers: new Headers({
        "x-middleware-override-headers": "host,x-kept,x-updated,x-added",
        "x-middleware-request-host": "localhost",
        "x-middleware-request-x-kept": "kept",
        "x-middleware-request-x-updated": "new",
        "x-middleware-request-x-added": "added",
        "x-middleware-next": "1",
      }),
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result).toEqual({
      ...event,
      headers: {
        host: "localhost",
        "x-kept": "kept",
        "x-updated": "new",
        "x-added": "added",
      },
      responseHeaders: {},
      isExternalRewrite: false,
    });
  });

  it("should return a response from middleware", async () => {
    const event = createEvent({});
    const body = toReadableStream("Hello, world!");

    middleware.mockResolvedValue({
      status: 200,
      headers: new Headers(),
      body,
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result).toEqual({
      type: "core",
      statusCode: 200,
      headers: {},
      body,
      isBase64Encoded: false,
    });
  });

  it("should return a response from middleware with set-cookie header", async () => {
    const event = createEvent({});
    const body = toReadableStream("Hello, world!");

    middleware.mockResolvedValue({
      status: 200,
      headers: new Headers({
        "set-cookie": "cookie=value",
      }),
      body,
    });
    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(middlewareLoader).toHaveBeenCalled();
    expect(result).toEqual({
      type: "core",
      statusCode: 200,
      headers: {
        "set-cookie": ["cookie=value"],
      },
      body,
      isBase64Encoded: false,
    });
  });

  it("should use the http event protocol when specified", async () => {
    const event = createEvent({
      url: "http://test.me/path",
      headers: {
        host: "test.me",
      },
    });
    await handleMiddleware(event, "", middlewareLoader);
    expect(middleware).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "http://test.me/path",
      }),
    );
  });

  it("should use the https event protocol when specified", async () => {
    const event = createEvent({
      url: "https://test.me/path",
      headers: {
        host: "test.me/path",
      },
    });
    await handleMiddleware(event, "", middlewareLoader);
    expect(middleware).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://test.me/path",
      }),
    );
  });

  it("should default to https protocol", async () => {
    const event = createEvent({
      url: "https://test.me/path",
      headers: {
        host: "test.me",
      },
    });
    await handleMiddleware(event, "", middlewareLoader);
    expect(middleware).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://test.me/path",
      }),
    );
  });

  it("should use the initial search query", async () => {
    const event = createEvent({
      url: "https://test.me/path?something=General%2520Banner",
      headers: {
        host: "test.me",
      },
    });
    await handleMiddleware(
      event,
      "?something=General%2520Banner",
      middlewareLoader,
    );
    expect(middleware).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://test.me/path?something=General%2520Banner",
      }),
    );
  });

  it("should preserve multiple set-cookie headers from a terminal middleware response", async () => {
    // Headers.forEach folds same-name headers; simulate that to keep the test
    // runtime-independent while getSetCookie() still returns them split.
    const foldingHeaders = {
      forEach(fn: (value: string, key: string) => void) {
        fn(
          "appSession.0=AAA; HttpOnly; Path=/, appSession.1=BBB; HttpOnly; Path=/, appSession.2=CCC; HttpOnly; Path=/",
          "Set-Cookie",
        );
        fn("https://example.com/", "Location");
      },
      get(name: string) {
        if (name.toLowerCase() === "location") return "https://example.com/";
        return null;
      },
      getSetCookie() {
        return [
          "appSession.0=AAA; HttpOnly; Path=/",
          "appSession.1=BBB; HttpOnly; Path=/",
          "appSession.2=CCC; HttpOnly; Path=/",
        ];
      },
    };

    const event = createEvent({});
    middleware.mockResolvedValue({
      status: 302,
      headers: foldingHeaders,
      body: null,
    });

    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(result.headers["set-cookie"]).toEqual([
      "appSession.0=AAA; HttpOnly; Path=/",
      "appSession.1=BBB; HttpOnly; Path=/",
      "appSession.2=CCC; HttpOnly; Path=/",
    ]);
    expect(result.headers.location).toEqual("https://example.com/");
  });

  it("should split the compound set-cookie header Next uses for cookies() in the middleware", async () => {
    // Next folds the cookies set through `cookies()` in the middleware into a
    // single comma-joined `set-cookie` header.
    const compoundCookie =
      "compound1=value1; Path=/; Expires=Thu, 01 Jan 2026 00:00:00 GMT, compound2=value2; Path=/; HttpOnly";
    const foldingHeaders = {
      forEach(fn: (value: string, key: string) => void) {
        fn(compoundCookie, "set-cookie");
        fn("http://localhost/rewrite", "x-middleware-rewrite");
      },
      get(name: string) {
        if (name.toLowerCase() === "x-middleware-rewrite")
          return "http://localhost/rewrite";
        return null;
      },
      getSetCookie() {
        return [compoundCookie];
      },
    };

    const event = createEvent({ headers: { host: "localhost" } });
    middleware.mockResolvedValue({
      status: 200,
      headers: foldingHeaders,
      body: null,
    });

    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(result.responseHeaders?.["set-cookie"]).toEqual([
      "compound1=value1; Path=/; Expires=Thu, 01 Jan 2026 00:00:00 GMT",
      "compound2=value2; Path=/; HttpOnly",
    ]);
  });

  it.each([
    "x-middleware-override-headers",
    "x-middleware-next",
    "x-middleware-rewrite",
    "x-middleware-redirect",
    "x-middleware-refresh",
  ])("should not expose the internal %s header", async (header) => {
    middleware.mockResolvedValue({
      status: 200,
      // `x-middleware-rewrite` is parsed as a URL
      headers: new Headers({ [header]: "http://on/path", "x-custom": "value" }),
      body: null,
    });
    const event = createEvent({ headers: { host: "on" } });

    const result = await handleMiddleware(event, "", middlewareLoader);

    const headers =
      "statusCode" in result ? result.headers : result.responseHeaders;
    expect(headers).toEqual(expect.objectContaining({ "x-custom": "value" }));
    expect(headers).not.toHaveProperty(header);
  });

  describe("x-middleware-set-cookie", () => {
    it("should not expose it on a redirect response", async () => {
      const response = NextResponse.redirect("https://example.com/somewhere");
      response.cookies.set("session", "secret", {
        httpOnly: true,
        secure: true,
      });
      // Sanity check: NextResponse copies the cookies in the internal header
      expect(response.headers.get("x-middleware-set-cookie")).toContain(
        "session=secret",
      );
      middleware.mockResolvedValue(response);

      const result = await handleMiddleware(
        createEvent({}),
        "",
        middlewareLoader,
      );

      expect(result.statusCode).toEqual(307);
      expect(result.headers).not.toHaveProperty("x-middleware-set-cookie");
      expect(result.headers["set-cookie"]).toEqual([
        "session=secret; Path=/; Secure; HttpOnly",
      ]);
    });

    it("should not expose it on a direct response", async () => {
      const response = NextResponse.json({ token: "abc" });
      response.cookies.set("session", "secret", { httpOnly: true });
      response.cookies.set("other", "value");
      middleware.mockResolvedValue(response);

      const result = await handleMiddleware(
        createEvent({}),
        "",
        middlewareLoader,
      );

      expect(result.statusCode).toEqual(200);
      expect(result.headers).not.toHaveProperty("x-middleware-set-cookie");
      expect(result.headers["set-cookie"]).toEqual([
        "session=secret; Path=/; HttpOnly",
        "other=value; Path=/",
      ]);
    });

    it("should forward it on the request only for next()", async () => {
      const response = NextResponse.next();
      response.cookies.set("session", "secret", { httpOnly: true });
      middleware.mockResolvedValue(response);

      const result = await handleMiddleware(
        createEvent({}),
        "",
        middlewareLoader,
      );

      expect(result.responseHeaders).not.toHaveProperty(
        "x-middleware-set-cookie",
      );
      expect(result.responseHeaders?.["set-cookie"]).toEqual([
        "session=secret; Path=/; HttpOnly",
      ]);
      expect(result.headers["x-middleware-set-cookie"]).toEqual(
        "session=secret; Path=/; HttpOnly",
      );
    });

    it("should forward it on the request only for rewrite()", async () => {
      const response = NextResponse.rewrite("http://localhost/rewrite");
      response.cookies.set("session", "secret", { httpOnly: true });
      middleware.mockResolvedValue(response);

      const result = await handleMiddleware(
        createEvent({ headers: { host: "localhost" } }),
        "",
        middlewareLoader,
      );

      expect(result.rawPath).toEqual("/rewrite");
      expect(result.responseHeaders).not.toHaveProperty(
        "x-middleware-set-cookie",
      );
      expect(result.headers["x-middleware-set-cookie"]).toEqual(
        "session=secret; Path=/; HttpOnly",
      );
    });

    // Next.js also forwards it on the request proxied to the external origin.
    it("should forward it on the request only for an external rewrite", async () => {
      const response = NextResponse.rewrite("https://external.example/path");
      response.cookies.set("session", "secret", { httpOnly: true });
      middleware.mockResolvedValue(response);

      const result = await handleMiddleware(
        createEvent({ headers: { host: "localhost" } }),
        "",
        middlewareLoader,
      );

      expect(result.isExternalRewrite).toBe(true);
      expect(result.headers["x-middleware-set-cookie"]).toEqual(
        "session=secret; Path=/; HttpOnly",
      );
      expect(result.responseHeaders).not.toHaveProperty(
        "x-middleware-set-cookie",
      );
      expect(result.responseHeaders?.["set-cookie"]).toEqual([
        "session=secret; Path=/; HttpOnly",
      ]);
    });

    // Next.js applies the `x-middleware-override-headers` allowlist before forwarding it.
    it("should forward it on the request when the middleware overrides the request headers", async () => {
      const response = NextResponse.next({
        request: {
          headers: new Headers({ host: "localhost", "x-added": "1" }),
        },
      });
      response.cookies.set("session", "secret", { httpOnly: true });
      middleware.mockResolvedValue(response);

      const result = await handleMiddleware(
        createEvent({ headers: { host: "localhost", "x-deleted": "1" } }),
        "",
        middlewareLoader,
      );

      expect(result.headers).toEqual({
        host: "localhost",
        "x-added": "1",
        "x-middleware-set-cookie": "session=secret; Path=/; HttpOnly",
      });
      expect(result.responseHeaders).not.toHaveProperty(
        "x-middleware-set-cookie",
      );
      expect(result.responseHeaders?.["set-cookie"]).toEqual([
        "session=secret; Path=/; HttpOnly",
      ]);
    });
  });

  it("should preserve multiple set-cookie headers when middleware returns next() with a rewrite", async () => {
    const foldingHeaders = {
      forEach(fn: (value: string, key: string) => void) {
        fn(
          "appSession.0=AAA; HttpOnly; Path=/, appSession.1=BBB; HttpOnly; Path=/",
          "set-cookie",
        );
        fn("http://localhost/rewrite", "x-middleware-rewrite");
      },
      get(name: string) {
        if (name.toLowerCase() === "x-middleware-rewrite")
          return "http://localhost/rewrite";
        return null;
      },
      getSetCookie() {
        return [
          "appSession.0=AAA; HttpOnly; Path=/",
          "appSession.1=BBB; HttpOnly; Path=/",
        ];
      },
    };

    const event = createEvent({ headers: { host: "localhost" } });
    middleware.mockResolvedValue({
      status: 200,
      headers: foldingHeaders,
      body: null,
    });

    const result = await handleMiddleware(event, "", middlewareLoader);

    expect(result.responseHeaders?.["set-cookie"]).toEqual([
      "appSession.0=AAA; HttpOnly; Path=/",
      "appSession.1=BBB; HttpOnly; Path=/",
    ]);
  });
});
