import {
  NO_STORE_CACHE_CONTROL,
  fixCacheControlForError,
  hasPreviewModeCookie,
  resolveCacheControl,
} from "@opennextjs/aws/utils/cacheHeaders.js";
import { vi } from "vitest";

describe("fixCacheControlForError", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([404, 500])("should set no-store for a %i", (statusCode) => {
    const headers: Record<string, string> = {
      "cache-control": "s-maxage=31536000",
    };

    fixCacheControlForError(headers, statusCode);

    expect(headers["cache-control"]).toBe(NO_STORE_CACHE_CONTROL);
  });

  it("should set the header when it is absent", () => {
    const headers: Record<string, string> = {};

    fixCacheControlForError(headers, 404);

    expect(headers["cache-control"]).toBe(NO_STORE_CACHE_CONTROL);
  });

  // Other error statuses are produced by the application, which owns their cache headers.
  it.each([200, 301, 400, 403, 410, 503])(
    "should leave a %i untouched",
    (statusCode) => {
      const headers: Record<string, string> = {
        "cache-control": "s-maxage=31536000",
      };

      fixCacheControlForError(headers, statusCode);

      expect(headers["cache-control"]).toBe("s-maxage=31536000");
    },
  );

  it("should not touch the other headers", () => {
    const headers: Record<string, string> = { etag: "abc" };

    fixCacheControlForError(headers, 404);

    expect(headers.etag).toBe("abc");
  });

  it("should be a no-op when OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS is true", () => {
    vi.stubEnv("OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS", "true");
    const headers: Record<string, string> = {
      "cache-control": "s-maxage=31536000",
    };

    fixCacheControlForError(headers, 404);

    expect(headers["cache-control"]).toBe("s-maxage=31536000");
  });

  it("should still apply when OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS is not exactly `true`", () => {
    vi.stubEnv("OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS", "1");
    const headers: Record<string, string> = {};

    fixCacheControlForError(headers, 404);

    expect(headers["cache-control"]).toBe(NO_STORE_CACHE_CONTROL);
  });
});

describe("resolveCacheControl", () => {
  const PUBLIC = "public, s-maxage=600";

  it.each([
    "private",
    "no-store",
    "no-cache",
    "public, no-cache",
    " PRIVATE , max-age=0",
  ])("should keep %s", (value) => {
    expect(resolveCacheControl(value, PUBLIC)).toBe(value);
  });

  it("should handle a list of values", () => {
    expect(resolveCacheControl(["public", "no-store"], PUBLIC)).toBe(
      "public,no-store",
    );
    expect(resolveCacheControl(["public", "s-maxage=60"], PUBLIC)).toBe(PUBLIC);
  });

  it.each([
    undefined,
    "",
    "public, s-maxage=600",
    "s-maxage=60, stale-while-revalidate=30",
    "max-age=0, must-revalidate",
    "privately",
    "x-no-store",
    // Qualified directives only apply to the listed header fields
    'private="set-cookie", s-maxage=60',
    'no-cache="set-cookie", s-maxage=60',
    'private="x-a, no-store, x-b", s-maxage=60',
  ])("should not keep %s", (value) => {
    expect(resolveCacheControl(value, PUBLIC)).toBe(PUBLIC);
  });

  it.each([PUBLIC, 'private="set-cookie", s-maxage=60'])(
    "should replace an initial value that allows shared caches (%s)",
    (initialValue) => {
      expect(resolveCacheControl("private, no-store", initialValue)).toBe(
        "private, no-store",
      );
    },
  );

  it.each([
    ["private, no-store", "public, no-cache", "private, no-store"],
    ["private, no-store", "private, max-age=60", "private, no-store"],
    ["no-cache", "private, no-store", "private, no-store"],
    ["private, max-age=300", "private, no-store", "private, no-store"],
    [
      "private, max-age=300",
      "public, no-cache",
      "private, max-age=300, no-cache",
    ],
    [
      "public, no-cache",
      "private, max-age=300",
      "private, max-age=300, no-cache",
    ],
    ["private, no-cache", "no-cache", "private, no-cache"],
    ["private", "private, no-cache", "private, no-cache"],
  ])(
    "resolves handler %s and middleware %s to %s",
    (handler, initial, expected) => {
      expect(resolveCacheControl(handler, initial)).toBe(expected);
    },
  );

  it("preserves a resolved no-store policy identical to the dynamic page default", () => {
    expect(resolveCacheControl(NO_STORE_CACHE_CONTROL, PUBLIC)).toBe(
      NO_STORE_CACHE_CONTROL,
    );
  });
});

describe("hasPreviewModeCookie", () => {
  it.each([
    "__prerender_bypass=abc",
    "a=1; __prerender_bypass=abc",
    "__next_preview_data=xyz; b=2",
  ])("should be true for %s", (cookie) => {
    expect(hasPreviewModeCookie(cookie)).toBe(true);
  });

  it.each([undefined, "", "a=1; b=2"])("should be false for %s", (cookie) => {
    expect(hasPreviewModeCookie(cookie)).toBe(false);
  });
});
