import { expect, test } from "@playwright/test";

test("Next config headers with i18n", async ({ page }) => {
  const responsePromise = page.waitForResponse((response) => {
    return response.status() === 200;
  });
  await page.goto("/");

  const response = await responsePromise;
  // Response header should be set
  const headers = response.headers();
  // Headers from next.config.js should be set
  expect(headers["x-custom-header"]).toEqual("my custom header value");

  // Headers from middleware should be set
  expect(headers["x-from-middleware"]).toEqual("true");
});

// Next.js only uses the visitor preferences to redirect `/`.
// A path is rendered, and seen by the middleware, with its own locale or the default locale.
for (const [path, expectedLocale, preferredLocale] of [
  ["/ssr/", "en", "nl"],
  ["/nl/ssr/", "nl", "en"],
] as const) {
  for (const [name, headers] of [
    ["no preference", {}],
    ["an Accept-Language header", { "accept-language": preferredLocale }],
    ["a NEXT_LOCALE cookie", { cookie: `NEXT_LOCALE=${preferredLocale}` }],
  ] as const) {
    test(`Middleware uses the "${expectedLocale}" locale for ${path} with ${name}`, async ({
      request,
    }) => {
      const response = await request.get(path, {
        headers,
        maxRedirects: 0,
      });

      expect(response.status()).toEqual(200);
      expect(response.headers()["x-middleware-locale"]).toEqual(expectedLocale);
      expect(await response.text()).toContain(`"locale":"${expectedLocale}"`);
    });
  }
}
