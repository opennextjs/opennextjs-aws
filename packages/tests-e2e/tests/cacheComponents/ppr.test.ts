import { expect, test } from "@playwright/test";

test.describe("PPR", () => {
  test("PPR should show loading first", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Incremental PPR" }).click();
    await page.waitForURL("/ppr");
    const loading = page.getByText("Loading...");
    await expect(loading).toBeVisible();
    const el = page.getByText("Dynamic Component");
    await expect(el).toBeVisible();
  });

  // A postponed route has no whole page RSC payload, Next.js answers 404 so that the client
  // falls back to a full navigation.
  test("PPR rsc prefetch request should not be served as a whole page", async ({
    request,
  }) => {
    const resp = await request.get("/ppr", {
      headers: { rsc: "1", "next-router-prefetch": "1" },
    });
    expect(resp.status()).toEqual(404);
    const headers = resp.headers();
    expect(headers["x-nextjs-postponed"]).toEqual("1");
    expect(headers["x-nextjs-cache"]).toEqual("HIT");
  });

  test("PPR rsc prefetch request should be cached", async ({ request }) => {
    // Next.js redirects to the URL with the `_rsc` query matching the headers.
    const resp = await request.get("/ppr", {
      headers: {
        rsc: "1",
        "next-router-prefetch": "1",
        "next-router-segment-prefetch": "/_tree",
      },
    });
    expect(resp.status()).toEqual(200);
    const headers = resp.headers();
    expect(headers["x-nextjs-postponed"]).toBeDefined();
    expect(headers["x-nextjs-cache"]).toEqual("HIT");
    expect(headers["cache-control"]).toEqual("s-maxage=31536000");
  });
});
