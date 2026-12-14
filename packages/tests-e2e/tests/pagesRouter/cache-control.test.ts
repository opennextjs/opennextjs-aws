import { expect, test } from "@playwright/test";

// The app uses `trailingSlash: true` and i18n: the canonical path ends with a slash
// while the pages manifest keys are localized and have no trailing slash.
test.describe("cache-control for fully static pages", () => {
  for (const path of [
    "/fallback-intercepted/static/",
    "/en/fallback-intercepted/static/",
    "/nl/fallback-intercepted/static/",
  ]) {
    test(`should be cached by the CDN for ${path}`, async ({ request }) => {
      const res = await request.get(path, { maxRedirects: 0 });

      expect(res.status()).toBe(200);
      expect(res.headers()["cache-control"]).toBe(
        "public, max-age=0, s-maxage=31536000, must-revalidate",
      );
    });
  }

  test("should not be cached for a prefetch request", async ({ request }) => {
    const res = await request.get("/fallback-intercepted/static/", {
      headers: { "x-middleware-prefetch": "1" },
      maxRedirects: 0,
    });

    expect(res.headers()["cache-control"]).not.toBe(
      "public, max-age=0, s-maxage=31536000, must-revalidate",
    );
  });
});
