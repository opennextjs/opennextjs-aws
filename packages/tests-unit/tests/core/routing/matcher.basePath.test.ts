import { handleFallbackFalse } from "@opennextjs/aws/core/routing/matcher.js";
import { convertFromQueryString } from "@opennextjs/aws/core/routing/util.js";
import type { PrerenderManifest } from "@opennextjs/aws/types/next-types.js";
import type { InternalEvent } from "@opennextjs/aws/types/open-next.js";
import { describe, expect, it, vi } from "vitest";

// An app with a basePath: the route matchers expect it, the prerender manifest has none
vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  NextConfig: { basePath: "/base" },
  AppPathRoutesManifest: {
    "/docs/[...slug]/page": "/docs/[...slug]",
    "/docs/intro/page": "/docs/intro",
  },
  RoutesManifest: {
    version: 3,
    pages404: true,
    caseSensitive: false,
    basePath: "/base",
    locales: [],
    redirects: [],
    headers: [],
    routes: {
      dynamic: [
        {
          page: "/docs/[...slug]",
          regex: "^/docs/(.+?)(?:/)?$",
          routeKeys: { nxtPslug: "nxtPslug" },
          namedRegex: "^/docs/(?<nxtPslug>.+?)(?:/)?$",
        },
      ],
      static: [
        {
          page: "/docs/intro",
          regex: "^/docs/intro(?:/)?$",
          routeKeys: {},
          namedRegex: "^/docs/intro(?:/)?$",
        },
      ],
    },
  },
  PagesManifest: {},
}));

function createEvent(
  path: string,
  { method = "GET", headers = {} }: Partial<InternalEvent> = {},
): InternalEvent {
  const url = `https://on${path}`;
  const { pathname, search } = new URL(url);
  return {
    type: "core",
    method,
    rawPath: pathname,
    url,
    body: Buffer.from(""),
    headers,
    query: convertFromQueryString(search.slice(1)),
    cookies: {},
    remoteAddress: "::1",
  };
}

// `/docs/[...slug]` is a `fallback: false` App Router page
const prerenderManifest = {
  routes: { "/docs/a": { initialRevalidateSeconds: false } },
  dynamicRoutes: {
    "/docs/[...slug]": {
      routeRegex: "^/docs/(.+?)(?:/)?$",
      fallback: false,
      dataRouteRegex: "^/docs/(.+?)\\.rsc$",
    },
  },
  preview: { previewModeId: "id" },
} satisfies PrerenderManifest;

describe("handleFallbackFalse with a basePath", () => {
  it("should 404 a route that is not prerendered", () => {
    const response = handleFallbackFalse(
      createEvent("/base/docs/missing"),
      prerenderManifest,
    );

    expect(response.event.rawPath).toBe("/404");
    expect(response.event.url).toBe("https://on/base/404");
  });

  it("should serve a prerendered route", () => {
    const event = createEvent("/base/docs/a");

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event).toBe(event);
    expect(response.isISR).toBe(true);
  });

  it("should serve a static route matched by the fallback route", () => {
    const event = createEvent("/base/docs/intro");

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event).toBe(event);
  });

  it("should not 404 a forwarded Server Action", () => {
    const event = createEvent("/base/docs/_forwarded-action", {
      method: "POST",
      headers: { "next-action": "abc", "x-action-forwarded": "1" },
    });

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event).toBe(event);
    expect(response.isISR).toBe(false);
  });

  it.each([
    ["a prerendered path", "/docs/a"],
    ["a missing fallback path", "/docs/missing"],
    ["a path sharing only the basePath prefix", "/base-other/docs/a"],
  ])("should ignore %s outside basePath", (_, path) => {
    const event = createEvent(path);

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event).toBe(event);
    expect(response.isISR).toBe(false);
  });
});
