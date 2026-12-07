import { expect, test } from "@playwright/test";

test("Middleware Next Status Code", async ({ page }) => {
  const response = await page.goto("/next-status-code");

  expect(response?.status()).toBe(404);
  const el = page.getByText("Next Status Code", { exact: true });
  await expect(el).toBeVisible();
});

test("Middleware Next Status Code with fetch", async ({ request }) => {
  const response = await request.get("/next-status-code");

  expect(response.status()).toBe(404);
  expect(await response.text()).toContain("Next Status Code");
});

test("Middleware Next Status Code on dynamic page", async ({
  page,
  request,
}) => {
  const response = await page.goto("/next-status-code-dynamic");

  expect(response?.status()).toBe(404);
  const el = page.getByText("Next Status Code Dynamic", { exact: true });
  await expect(el).toBeVisible();

  const fetchResponse = await request.get("/next-status-code-dynamic");
  expect(fetchResponse.status()).toBe(404);
  expect(await fetchResponse.text()).toContain("Next Status Code Dynamic");
});

test("Middleware Next Redirect", async ({ page, request }) => {
  const response = await request.get("/next-redirect", { maxRedirects: 0 });

  expect(response.status()).toBe(307);
  expect(response.headers().location).toMatch(/\/redirect-destination$/);

  await page.goto("/next-redirect");
  await page.waitForURL("/redirect-destination");
  const el = page.getByText("Redirect Destination", { exact: true });
  await expect(el).toBeVisible();
});
