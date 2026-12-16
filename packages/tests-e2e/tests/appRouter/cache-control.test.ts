import { expect, test } from "@playwright/test";

// `next.config` sets `Cache-Control: public, s-maxage=600` on `/cache-control/*` and
// `/api/cache-control/private`.

const DRAFT = "private, no-cache, no-store, max-age=0, must-revalidate";

test.describe("Cache-Control precedence", () => {
  test("keeps an explicit route handler Cache-Control identical to Next's page default", async ({
    request,
  }) => {
    const response = await request.get("/api/cache-control/private");

    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe(DRAFT);
  });

  test("replaces the Next.js default Cache-Control with the next.config one", async ({
    request,
  }) => {
    const response = await request.get("/cache-control/dynamic");

    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("public, s-maxage=600");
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

    const response = await request.get("/cache-control/draft", {
      headers: { cookie },
    });

    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(">draft<");
    expect(response.headers()["cache-control"]).toBe(DRAFT);
  });
});
