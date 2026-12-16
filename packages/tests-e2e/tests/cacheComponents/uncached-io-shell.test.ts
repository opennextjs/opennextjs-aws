import { type APIRequestContext, expect, test } from "@playwright/test";

// A prerendered page with a hole that does fast, untracked I/O (Node.js `randomBytes`).
// The I/O must stay out of the static shell, both when the shell is prerendered at build
// time and when it is regenerated at runtime after a tag invalidation: otherwise the value
// of one render would be cached and served to every request.
const path = "/use-cache/prerendered-uncached";

async function readDocument(request: APIRequestContext) {
  const response = await request.get(path);
  expect(response.status()).toBe(200);
  const html = await response.text();
  return {
    cached: html.match(/data-testid="prerendered-value">(\d+)</)?.[1],
    token: html.match(/data-testid="uncached-token">([0-9a-f]{32})</)?.[1],
    // As an element, not only in the RSC payload, which always lists the fallback
    hasFallback: html.includes("<p>Loading uncached data...</p>"),
  };
}

async function expectUncachedTokenOutOfShell(request: APIRequestContext) {
  const first = await readDocument(request);
  const second = await readDocument(request);

  // The shell holds the fallback, the token is streamed into the hole for each request.
  expect(first.hasFallback, "the static shell should hold the fallback").toBe(
    true,
  );
  expect(first.token, "the document should contain the token").toBeDefined();
  expect(second.token).not.toEqual(first.token);
}

test.describe("Uncached I/O in a prerendered page", () => {
  test("stays out of the shell prerendered at build time", async ({
    request,
  }) => {
    await expectUncachedTokenOutOfShell(request);
  });

  test("stays out of the shell regenerated after a tag invalidation", async ({
    request,
  }) => {
    test.setTimeout(60000);
    const { cached: initial } = await readDocument(request);
    expect(initial).toBeDefined();

    const response = await request.get("/api/revalidate-stale?id=uncached");
    expect(await response.text()).toEqual("DONE");

    // A stale response is allowed while the page regenerates in the background.
    let cached = initial;
    for (let attempt = 0; attempt < 15 && cached === initial; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      ({ cached } = await readDocument(request));
    }
    expect(cached, "the page should have been regenerated").not.toEqual(
      initial,
    );

    await expectUncachedTokenOutOfShell(request);
  });
});
