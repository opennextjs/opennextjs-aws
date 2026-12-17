import { expect, test } from "@playwright/test";

// `next.config` sets `Cache-Control: public, s-maxage=600` on `/cache-control/*` and
// `/api/cache-control/private`, the middleware sets a `Cache-Control` on `/cache-control-middleware/*`.

const NO_STORE = "private, no-store";
const DRAFT = "private, no-cache, no-store, max-age=0, must-revalidate";

test.describe("Cache-Control precedence", () => {
  for (const path of [
    "/cache-control/ssr",
    "/cache-control/initial-props",
    "/cache-control-middleware/ssr",
  ]) {
    test(`keeps a private handler Cache-Control (${path})`, async ({
      request,
    }) => {
      const response = await request.get(path);

      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toBe(NO_STORE);
      // Not the default middleware branch
      expect(response.headers()["x-from-middleware"]).toBeUndefined();
    });
  }

  test("keeps an explicit API Cache-Control identical to Next's page default", async ({
    request,
  }) => {
    const response = await request.get("/api/cache-control/private");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe(DRAFT);
  });

  test("keeps a private middleware Cache-Control over a public handler one", async ({
    request,
  }) => {
    const response = await request.get("/cache-control-middleware/gate");

    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe(NO_STORE);
    // Not the default middleware branch
    expect(response.headers()["x-from-middleware"]).toBeUndefined();
  });

  test("replaces the Next.js default Cache-Control with the next.config one", async ({
    request,
  }) => {
    const response = await request.get("/cache-control/ssr-default");

    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("public, s-maxage=600");
  });

  test("keeps the next.config Cache-Control over the ISR default", async ({
    request,
  }) => {
    const response = await request.get("/cache-control/ssg");

    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(">published<");
    // OpenNext sets the remaining TTL of a cache hit (see `fixISRHeaders`)
    const sMaxAge = Number(
      response.headers()["cache-control"]?.match(/s-maxage=(\d+)/)?.[1],
    );
    expect(sMaxAge).toBeGreaterThan(0);
    expect(sMaxAge).toBeLessThanOrEqual(600);
  });

  test("does not let a draft mode page be cached", async ({ request }) => {
    const draft = await request.get("/api/cache-control/draft");
    expect(draft.status()).toBe(200);
    // The cookie is `Secure`, send it explicitly to also work over http
    const cookie = draft
      .headersArray()
      .filter(({ name }) => name.toLowerCase() === "set-cookie")
      .map(({ value }) => value.split(";")[0])
      .join("; ");
    expect(cookie).toContain("__prerender_bypass=");

    // The deployed CloudFront cache key ignores cookies: without a unique query string, it serves the published page
    // cached by another test. A CDN in front of an app using draft mode must bypass its cache for that cookie.
    const response = await request.get(
      `/cache-control/ssg/?draft=${Date.now()}`,
      { headers: { cookie } },
    );

    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(">draft<");
    expect(response.headers()["cache-control"]).toBe(DRAFT);
  });
});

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
});
