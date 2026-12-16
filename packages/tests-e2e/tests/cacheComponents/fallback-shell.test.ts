import { type Page, expect, test } from "@playwright/test";

// A path outside `generateStaticParams` is served from the fallback shell of the route. Once the
// shell is stale, it is served stale and regenerated in the background, as with `next start`.

// Each read uses a new path: Next.js can upgrade a visited path into its own cache entry.
async function readShellValue(page: Page) {
  const id = crypto.randomUUID();
  const response = await page.goto(`/use-cache/fallback-shell/${id}`);
  expect(response?.status()).toEqual(200);
  await expect(page.getByTestId("fallback-param")).toHaveText(id);
  return page.getByTestId("prerendered-value").textContent();
}

test("a stale fallback shell is regenerated in the background", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  const initial = await readShellValue(page);

  const response = await request.get("/api/revalidate-stale?id=fallback-shell");
  expect(await response.text()).toEqual("DONE");

  let current: string | null = initial;
  for (let attempt = 0; attempt < 15 && current === initial; attempt++) {
    await page.waitForTimeout(1000);
    current = await readShellValue(page);
  }
  expect(current).not.toEqual(initial);

  // The regenerated shell is cached and serves every new path
  expect(await readShellValue(page)).toEqual(current);
});
