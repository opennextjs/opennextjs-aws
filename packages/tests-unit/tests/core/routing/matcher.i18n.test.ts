import { handleFallbackFalse } from "@opennextjs/aws/core/routing/matcher.js";
import type { PrerenderManifest } from "@opennextjs/aws/types/next-types.js";
import type { InternalEvent } from "@opennextjs/aws/types/open-next.js";
import { describe, expect, it, vi } from "vitest";

// With i18n, the route regexes and the App Router keys of the prerender manifest
// have no locale while the Pages Router keys do.
// Mirrors the pages-router example: `en`/`nl` locales and a root `/[[...page]]` catch-all.
vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  NextConfig: { i18n: { locales: ["en", "nl"], defaultLocale: "en" } },
  AppPathRoutesManifest: { "/app-ssg/[slug]/page": "/app-ssg/[slug]" },
  PagesManifest: {},
  RoutesManifest: {
    version: 3,
    pages404: true,
    caseSensitive: false,
    locales: ["en", "nl"],
    redirects: [],
    headers: [],
    rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
    routes: {
      static: [],
      dynamic: [
        { page: "/app-ssg/[slug]", regex: "^/app\\-ssg/([^/]+?)(?:/)?$" },
        { page: "/ssg/[slug]", regex: "^/ssg/([^/]+?)(?:/)?$" },
        { page: "/[[...page]]", regex: "^(?:/(.+?))?(?:/)?$" },
      ],
    },
  },
}));

const prerenderManifest = {
  routes: {
    "/en": { initialRevalidateSeconds: false },
    "/en/ssg/valid": { initialRevalidateSeconds: false },
    "/app-ssg/valid": { initialRevalidateSeconds: false },
  },
  dynamicRoutes: {
    "/ssg/[slug]": { routeRegex: "^/ssg/([^/]+?)(?:/)?$", fallback: false },
    "/app-ssg/[slug]": {
      routeRegex: "^/app\\-ssg/([^/]+?)(?:/)?$",
      fallback: false,
    },
    "/[[...page]]": { routeRegex: "^(?:/(.+?))?(?:/)?$", fallback: false },
  },
  preview: { previewModeId: "id" },
} satisfies PrerenderManifest;

function createEvent(rawPath: string): InternalEvent {
  return {
    type: "core",
    method: "GET",
    rawPath,
    url: `https://on${rawPath}`,
    body: Buffer.from(""),
    headers: {},
    query: {},
    cookies: {},
    remoteAddress: "::1",
  };
}

describe("handleFallbackFalse with i18n", () => {
  // Rewrites localize their destination (e.g. `/:nextInternalLocale/ssg/missing`)
  it.each([
    ["/ssg/valid"],
    ["/en/ssg/valid"],
    ["/en/ssg/valid/"],
    ["/app-ssg/valid"],
    ["/en/app-ssg/valid"],
    ["/"],
    ["/en"],
  ])("should serve the prerendered path %s", (rawPath) => {
    const event = createEvent(rawPath);

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event).toBe(event);
    expect(response.isISR).toBe(true);
  });

  it.each([
    ["/ssg/missing"],
    ["/en/ssg/missing"],
    ["/nl/ssg/missing"],
    // Only prerendered for the default locale (`getStaticPaths` paths without a locale)
    ["/nl/ssg/valid"],
    ["/en/app-ssg/missing"],
    // `/en` is the key of the default locale root, not of `/nl/en`
    ["/nl"],
    ["/nl/en"],
    ["/nl/en/ssg/valid"],
  ])("should 404 the path %s that is not prerendered", (rawPath) => {
    const response = handleFallbackFalse(
      createEvent(rawPath),
      prerenderManifest,
    );

    expect(response.event.rawPath).toBe("/404");
    expect(response.event.headers["x-invoke-status"]).toBe("404");
    expect(response.isISR).toBe(false);
  });
});
