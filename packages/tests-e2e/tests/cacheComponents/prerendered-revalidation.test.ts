import { type Page, expect, test } from "@playwright/test";

// A page prerendered at build time with a static shell and a postponed hole. After its
// tag is invalidated or its `revalidate` time has elapsed, a stale response is allowed while
// the entry regenerates in the background, but the new value must show up within a few
// requests. A value regenerated after a tag invalidation must then stay.
async function readValue(
  page: Page,
  path: string,
  testId = "prerendered-value",
) {
  const response = await page.goto(path);
  expect(response?.status()).toEqual(200);
  await expect(page.getByTestId("prerendered-dynamic")).toBeVisible();
  return page.getByTestId(testId).textContent();
}

async function expectNewValue(
  page: Page,
  path: string,
  initial: string | null,
  testId?: string,
  // `false` for a short `revalidate`: the entry can be regenerated again before the next read
  expectCached = true,
) {
  let current: string | null = initial;
  for (let attempt = 0; attempt < 15 && current === initial; attempt++) {
    await page.waitForTimeout(1000);
    current = await readValue(page, path, testId);
  }
  expect(current).not.toEqual(initial);

  if (expectCached) {
    // The regenerated entry is cached: later requests keep serving it.
    expect(await readValue(page, path, testId)).toEqual(current);
  }
  return current;
}

test.describe("Prerendered PPR page revalidation", () => {
  test("revalidateTag with the max profile regenerates the page", async ({
    page,
    request,
  }) => {
    // Two regeneration cycles
    test.setTimeout(90000);
    const path = "/use-cache/prerendered/route-handler";
    const initial = await readValue(page, path);

    let response = await request.get("/api/revalidate-stale?id=route-handler");
    expect(await response.text()).toEqual("DONE");

    const regenerated = await expectNewValue(page, path, initial);

    // Revalidating again within SQS FIFO's 5-minute deduplication window must not be dropped.
    response = await request.get("/api/revalidate-stale?id=route-handler");
    expect(await response.text()).toEqual("DONE");

    await expectNewValue(page, path, regenerated);
  });

  test("a spoofed x-isr header does not prevent the regeneration", async ({
    page,
    request,
  }) => {
    test.setTimeout(60000);
    const path = "/use-cache/prerendered/spoofed-isr";
    const initial = await readValue(page, path);

    const response = await request.get("/api/revalidate-stale?id=spoofed-isr");
    expect(await response.text()).toEqual("DONE");

    // An ISR revalidation does not queue a revalidation of the page: without the preview
    // mode id, `x-isr` must not mark these requests as ISR revalidations.
    await page.setExtraHTTPHeaders({ "x-isr": "1" });
    await expectNewValue(page, path, initial);
  });

  test("updateTag in a server action regenerates the page", async ({
    page,
  }) => {
    test.setTimeout(60000);
    const path = "/use-cache/prerendered/server-action";
    const initial = await readValue(page, path);

    await page.getByTestId("update-tag").click();
    // The action re-renders the page with fresh data for the user who made the change.
    await expect(page.getByTestId("prerendered-value")).not.toHaveText(
      initial ?? "",
    );

    await expectNewValue(page, path, initial);
  });

  test("an elapsed revalidate time regenerates the page", async ({ page }) => {
    test.setTimeout(60000);
    const path = "/use-cache/prerendered-isr";
    // The value is cached with a 5 seconds `revalidate`
    const initial = await readValue(page, path, "isr");

    await expectNewValue(page, path, initial, "isr", false);
  });
});
