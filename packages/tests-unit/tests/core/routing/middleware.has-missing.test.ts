import { handleMiddleware } from "@opennextjs/aws/core/routing/middleware.js";
import { convertFromQueryString } from "@opennextjs/aws/core/routing/util.js";
import type { InternalEvent } from "@opennextjs/aws/types/open-next.js";
import { vi } from "vitest";

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  NextConfig: {},
  MiddlewareManifest: {
    sortedMiddleware: ["/"],
    middleware: {
      "/": {
        files: [],
        name: "middleware",
        page: "/",
        matchers: [
          {
            regexp: "^\\/has-query$",
            originalSource: "/has-query",
            has: [{ type: "query", key: "k", value: "secret" }],
          },
          {
            regexp: "^\\/has-query-presence$",
            originalSource: "/has-query-presence",
            has: [{ type: "query", key: "flag" }],
          },
          {
            regexp: "^\\/has-header$",
            originalSource: "/has-header",
            has: [{ type: "header", key: "X-Custom-Auth", value: "token-.*" }],
          },
          {
            regexp: "^\\/has-cookie$",
            originalSource: "/has-cookie",
            has: [{ type: "cookie", key: "session", value: "authorized" }],
          },
          {
            regexp: "^\\/has-host$",
            originalSource: "/has-host",
            has: [{ type: "host", value: "admin\\.example\\.com" }],
          },
          {
            regexp: "^\\/missing-query$",
            originalSource: "/missing-query",
            missing: [{ type: "query", key: "bypass", value: "1" }],
          },
          {
            regexp: "^\\/missing-header$",
            originalSource: "/missing-header",
            missing: [
              { type: "header", key: "next-router-prefetch" },
              { type: "header", key: "purpose", value: "prefetch" },
            ],
          },
          {
            regexp: "^\\/missing-cookie$",
            originalSource: "/missing-cookie",
            missing: [{ type: "cookie", key: "opt_out", value: "true" }],
          },
          {
            regexp: "^\\/missing-host$",
            originalSource: "/missing-host",
            missing: [{ type: "host", value: "internal\\.example\\.com" }],
          },
          {
            regexp: "^\\/combined$",
            originalSource: "/combined",
            has: [
              { type: "query", key: "mode", value: "preview" },
              { type: "cookie", key: "role", value: "editor" },
            ],
            missing: [{ type: "header", key: "x-bypass" }],
          },
          // Two matchers for the same path: first fails `has`, second matches.
          {
            regexp: "^\\/multi$",
            originalSource: "/multi",
            has: [{ type: "query", key: "k", value: "first" }],
          },
          {
            regexp: "^\\/multi$",
            originalSource: "/multi",
            has: [{ type: "header", key: "x-fallback", value: "yes" }],
          },
          // Matcher without `has` or `missing` (backward compatibility).
          {
            regexp: "^\\/plain$",
            originalSource: "/plain",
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

function createEvent({
  url = "https://example.com/",
  headers = {},
  cookies = {},
}: {
  url?: string;
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
}): InternalEvent {
  const { pathname, search } = new URL(url);
  return {
    type: "core",
    method: "GET",
    rawPath: pathname,
    url,
    body: Buffer.from(""),
    headers,
    query: convertFromQueryString(search.slice(1)),
    cookies,
    remoteAddress: "::1",
  };
}

function createMiddlewareLoader() {
  const middleware = vi
    .fn()
    .mockResolvedValue(new Response("matched", { status: 418 }));
  const middlewareLoader = vi.fn().mockResolvedValue({ default: middleware });
  return { middleware, middlewareLoader };
}

describe("handleMiddleware with has and missing matcher conditions", () => {
  describe("has conditions", () => {
    it("runs middleware when query has condition matches", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/has-query?k=secret",
      });

      const result = await handleMiddleware(
        event,
        "?k=secret",
        middlewareLoader,
      );

      expect(middlewareLoader).toHaveBeenCalledOnce();
      expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
    });

    it.each([
      "https://example.com/has-query",
      "https://example.com/has-query?k=wrong",
      "https://example.com/has-query?k=",
      "https://example.com/has-query?other=secret",
    ])(
      "skips middleware when query has condition fails for %s",
      async (url) => {
        const { middlewareLoader } = createMiddlewareLoader();
        const event = createEvent({ url });

        const result = await handleMiddleware(event, "", middlewareLoader);

        expect(middlewareLoader).not.toHaveBeenCalled();
        expect(result).toBe(event);
      },
    );

    it("runs middleware when any value of a repeated query param matches has", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/has-query?k=secret&k=benign",
      });

      const result = await handleMiddleware(
        event,
        "?k=secret&k=benign",
        middlewareLoader,
      );

      expect(middlewareLoader).toHaveBeenCalledOnce();
      expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
    });

    it("evaluates presence-only query has condition", async () => {
      const { middlewareLoader: loaderMatch } = createMiddlewareLoader();
      const matched = await handleMiddleware(
        createEvent({ url: "https://example.com/has-query-presence?flag=1" }),
        "?flag=1",
        loaderMatch,
      );
      expect(loaderMatch).toHaveBeenCalledOnce();
      expect(matched).toEqual(expect.objectContaining({ statusCode: 418 }));

      const { middlewareLoader: loaderEmpty } = createMiddlewareLoader();
      const emptyEvent = createEvent({
        url: "https://example.com/has-query-presence?flag=",
      });
      const skipped = await handleMiddleware(emptyEvent, "?flag=", loaderEmpty);
      expect(loaderEmpty).not.toHaveBeenCalled();
      expect(skipped).toBe(emptyEvent);
    });

    it("matches header has condition case-insensitively on header key", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/has-header",
        headers: { "x-custom-auth": "token-123" },
      });

      const result = await handleMiddleware(event, "", middlewareLoader);

      expect(middlewareLoader).toHaveBeenCalledOnce();
      expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
    });

    it("skips middleware when header has condition fails", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/has-header",
        headers: { "x-custom-auth": "invalid" },
      });

      const result = await handleMiddleware(event, "", middlewareLoader);

      expect(middlewareLoader).not.toHaveBeenCalled();
      expect(result).toBe(event);
    });

    it("matches cookie has condition", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/has-cookie",
        cookies: { session: "authorized" },
      });

      const result = await handleMiddleware(event, "", middlewareLoader);

      expect(middlewareLoader).toHaveBeenCalledOnce();
      expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
    });

    it("skips middleware when cookie has condition fails", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/has-cookie",
        cookies: { session: "guest" },
      });

      const result = await handleMiddleware(event, "", middlewareLoader);

      expect(middlewareLoader).not.toHaveBeenCalled();
      expect(result).toBe(event);
    });

    it("matches host has condition with port stripped and lowercased", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://admin.example.com:8443/has-host",
        headers: { host: "Admin.Example.COM:8443" },
      });

      const result = await handleMiddleware(event, "", middlewareLoader);

      expect(middlewareLoader).toHaveBeenCalledOnce();
      expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
    });

    it("skips middleware when host has condition fails", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/has-host",
        headers: { host: "www.example.com" },
      });

      const result = await handleMiddleware(event, "", middlewareLoader);

      expect(middlewareLoader).not.toHaveBeenCalled();
      expect(result).toBe(event);
    });
  });

  describe("missing conditions", () => {
    it("runs middleware when query missing condition is absent or non-matching", async () => {
      for (const url of [
        "https://example.com/missing-query",
        "https://example.com/missing-query?bypass=0",
        "https://example.com/missing-query?bypass=1&bypass=0",
      ]) {
        const { middlewareLoader } = createMiddlewareLoader();
        const event = createEvent({ url });

        const result = await handleMiddleware(event, "", middlewareLoader);

        expect(middlewareLoader).toHaveBeenCalledOnce();
        expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
      }
    });

    it("skips middleware when query missing condition matches", async () => {
      for (const url of [
        "https://example.com/missing-query?bypass=1",
        "https://example.com/missing-query?bypass=1&bypass=1",
      ]) {
        const { middlewareLoader } = createMiddlewareLoader();
        const event = createEvent({ url });

        const result = await handleMiddleware(event, "", middlewareLoader);

        expect(middlewareLoader).not.toHaveBeenCalled();
        expect(result).toBe(event);
      }
    });

    it("runs middleware when none of the missing headers match", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/missing-header",
        headers: { purpose: "navigation" },
      });

      const result = await handleMiddleware(event, "", middlewareLoader);

      expect(middlewareLoader).toHaveBeenCalledOnce();
      expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
    });

    it.each([
      { "next-router-prefetch": "1" },
      { purpose: "prefetch" },
      { "next-router-prefetch": "1", purpose: "prefetch" },
    ])(
      "skips middleware when any missing header condition matches (%o)",
      async (headers) => {
        const { middlewareLoader } = createMiddlewareLoader();
        const event = createEvent({
          url: "https://example.com/missing-header",
          headers,
        });

        const result = await handleMiddleware(event, "", middlewareLoader);

        expect(middlewareLoader).not.toHaveBeenCalled();
        expect(result).toBe(event);
      },
    );

    it("evaluates cookie missing condition", async () => {
      const { middlewareLoader: loaderRun } = createMiddlewareLoader();
      const ran = await handleMiddleware(
        createEvent({
          url: "https://example.com/missing-cookie",
          cookies: { opt_out: "false" },
        }),
        "",
        loaderRun,
      );
      expect(loaderRun).toHaveBeenCalledOnce();
      expect(ran).toEqual(expect.objectContaining({ statusCode: 418 }));

      const { middlewareLoader: loaderSkip } = createMiddlewareLoader();
      const skipEvent = createEvent({
        url: "https://example.com/missing-cookie",
        cookies: { opt_out: "true" },
      });
      const skipped = await handleMiddleware(skipEvent, "", loaderSkip);
      expect(loaderSkip).not.toHaveBeenCalled();
      expect(skipped).toBe(skipEvent);
    });

    it("evaluates host missing condition", async () => {
      const { middlewareLoader: loaderRun } = createMiddlewareLoader();
      const ran = await handleMiddleware(
        createEvent({
          url: "https://public.example.com/missing-host",
          headers: { host: "public.example.com" },
        }),
        "",
        loaderRun,
      );
      expect(loaderRun).toHaveBeenCalledOnce();
      expect(ran).toEqual(expect.objectContaining({ statusCode: 418 }));

      const { middlewareLoader: loaderSkip } = createMiddlewareLoader();
      const skipEvent = createEvent({
        url: "https://internal.example.com:3000/missing-host",
        headers: { host: "INTERNAL.example.com:3000" },
      });
      const skipped = await handleMiddleware(skipEvent, "", loaderSkip);
      expect(loaderSkip).not.toHaveBeenCalled();
      expect(skipped).toBe(skipEvent);
    });
  });

  describe("combined, multiple, and plain matchers", () => {
    it("requires all has conditions and none of the missing conditions", async () => {
      const { middlewareLoader: loaderMatch } = createMiddlewareLoader();
      const matched = await handleMiddleware(
        createEvent({
          url: "https://example.com/combined?mode=preview",
          cookies: { role: "editor" },
        }),
        "?mode=preview",
        loaderMatch,
      );
      expect(loaderMatch).toHaveBeenCalledOnce();
      expect(matched).toEqual(expect.objectContaining({ statusCode: 418 }));

      // Missing one of the `has` conditions
      const { middlewareLoader: loaderFailHas } = createMiddlewareLoader();
      const failHasEvent = createEvent({
        url: "https://example.com/combined?mode=preview",
        cookies: {},
      });
      expect(
        await handleMiddleware(failHasEvent, "?mode=preview", loaderFailHas),
      ).toBe(failHasEvent);
      expect(loaderFailHas).not.toHaveBeenCalled();

      // Violates `missing` condition
      const { middlewareLoader: loaderFailMissing } = createMiddlewareLoader();
      const failMissingEvent = createEvent({
        url: "https://example.com/combined?mode=preview",
        cookies: { role: "editor" },
        headers: { "x-bypass": "1" },
      });
      expect(
        await handleMiddleware(
          failMissingEvent,
          "?mode=preview",
          loaderFailMissing,
        ),
      ).toBe(failMissingEvent);
      expect(loaderFailMissing).not.toHaveBeenCalled();
    });

    it("falls through to a later matcher when the first fails its has condition", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/multi?k=other",
        headers: { "x-fallback": "yes" },
      });

      const result = await handleMiddleware(
        event,
        "?k=other",
        middlewareLoader,
      );

      expect(middlewareLoader).toHaveBeenCalledOnce();
      expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
    });

    it("skips middleware when all matchers for the path fail their has conditions", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({
        url: "https://example.com/multi?k=other",
        headers: { "x-fallback": "no" },
      });

      const result = await handleMiddleware(
        event,
        "?k=other",
        middlewareLoader,
      );

      expect(middlewareLoader).not.toHaveBeenCalled();
      expect(result).toBe(event);
    });

    it("still matches a plain matcher with no has or missing conditions", async () => {
      const { middlewareLoader } = createMiddlewareLoader();
      const event = createEvent({ url: "https://example.com/plain" });

      const result = await handleMiddleware(event, "", middlewareLoader);

      expect(middlewareLoader).toHaveBeenCalledOnce();
      expect(result).toEqual(expect.objectContaining({ statusCode: 418 }));
    });
  });

  describe("FunctionsConfigManifest (proxy.ts / Node.js middleware)", () => {
    it("evaluates has and missing conditions from functions-config-manifest.json", async () => {
      vi.resetModules();
      vi.doMock("@opennextjs/aws/adapters/config/index.js", () => ({
        NextConfig: {},
        MiddlewareManifest: {
          sortedMiddleware: [],
          middleware: {},
          functions: {},
          version: 2,
        },
        FunctionsConfigManifest: {
          version: 1,
          functions: {
            "/_middleware": {
              matchers: [
                {
                  regexp: "^\\/$",
                  originalSource: "/",
                  has: [{ type: "query", key: "k", value: "secret" }],
                  missing: [{ type: "header", key: "x-skip", value: "1" }],
                },
              ],
            },
          },
        },
        PrerenderManifest: {
          preview: {
            previewModeId: "preview",
          },
        },
      }));

      const { handleMiddleware: handleProxyMiddleware } = await import(
        "@opennextjs/aws/core/routing/middleware.js"
      );

      const { middlewareLoader: loaderMatch } = createMiddlewareLoader();
      const matched = await handleProxyMiddleware(
        createEvent({ url: "https://example.com/?k=secret" }),
        "?k=secret",
        loaderMatch,
      );
      expect(loaderMatch).toHaveBeenCalledOnce();
      expect(matched).toEqual(expect.objectContaining({ statusCode: 418 }));

      const { middlewareLoader: loaderNoQuery } = createMiddlewareLoader();
      const noQueryEvent = createEvent({ url: "https://example.com/" });
      expect(await handleProxyMiddleware(noQueryEvent, "", loaderNoQuery)).toBe(
        noQueryEvent,
      );
      expect(loaderNoQuery).not.toHaveBeenCalled();

      const { middlewareLoader: loaderSkipped } = createMiddlewareLoader();
      const skippedEvent = createEvent({
        url: "https://example.com/?k=secret",
        headers: { "x-skip": "1" },
      });
      expect(
        await handleProxyMiddleware(skippedEvent, "?k=secret", loaderSkipped),
      ).toBe(skippedEvent);
      expect(loaderSkipped).not.toHaveBeenCalled();
    });
  });
});
