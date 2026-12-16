import { expect, test } from "@playwright/test";

test("trailingSlash redirect", async ({ page }) => {
  const response = await page.goto("/ssr");

  expect(response?.request().redirectedFrom()?.url()).toMatch(/\/ssr$/);
  expect(response?.request().url()).toMatch(/\/ssr\/$/);
});

test("trailingSlash redirect with search parameters", async ({ page }) => {
  const response = await page.goto("/ssr?happy=true");

  expect(response?.request().redirectedFrom()?.url()).toMatch(
    /\/ssr\?happy=true$/,
  );
  expect(response?.request().url()).toMatch(/\/ssr\/\?happy=true$/);
});

test("trailingSlash redirect for API routes", async ({ request }) => {
  const response = await request.get("/api/hello?happy=true", {
    maxRedirects: 0,
  });

  expect(response.status()).toBe(308);
  expect(response.headers().location).toMatch(
    /^(https?:\/\/[^/]+)?\/api\/hello\/\?happy=true$/,
  );
});

test("trailingSlash redirect for API routes with __nextDataReq", async ({
  request,
}) => {
  const response = await request.get("/api/hello?__nextDataReq=1", {
    maxRedirects: 0,
  });

  expect(response.status()).toBe(308);
  expect(response.headers().location).toMatch(
    /^(https?:\/\/[^/]+)?\/api\/hello\/\?__nextDataReq=1$/,
  );
});

test("no trailingSlash redirect for data requests", async ({ request }) => {
  const html = await (await request.get("/ssr/")).text();
  const buildId = /"buildId":"([^"]+)"/.exec(html)?.[1];
  expect(buildId).toBeTruthy();

  const response = await request.get(`/_next/data/${buildId}/ssr.json`, {
    maxRedirects: 0,
  });

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/application\/json/);
});

test.describe("middleware pathname of data requests", () => {
  let buildId: string;

  test.beforeAll(async ({ request }) => {
    const html = await (await request.get("/ssr/")).text();
    const match = /"buildId":"([^"]+)"/.exec(html);
    expect(match).not.toBeNull();
    buildId = match![1];
  });

  for (const [page, data, pathname] of [
    ["/revalidate/2/", "revalidate/2.json", "/revalidate/2/"],
    ["/nl/revalidate/2/", "nl/revalidate/2.json", "/revalidate/2/"],
  ]) {
    test(`the middleware sees ${pathname} for ${data} as for ${page}`, async ({
      request,
    }) => {
      const pageResponse = await request.get(page, { maxRedirects: 0 });
      expect(pageResponse.status()).toBe(200);
      expect(pageResponse.headers()["x-test-pathname"]).toBe(pathname);

      const dataResponse = await request.get(`/_next/data/${buildId}/${data}`, {
        maxRedirects: 0,
      });
      expect(dataResponse.status()).toBe(200);
      expect(dataResponse.headers()["content-type"]).toMatch(
        /application\/json/,
      );
      expect(dataResponse.headers()["x-test-pathname"]).toBe(pathname);
    });
  }

  // The canonical path of a file-like last segment has no trailing slash: the middleware must never see one.
  test("trailingSlash redirect removes the trailing slash of a file-like path", async ({
    request,
  }) => {
    const response = await request.get("/docs/v1.2/?a=1", { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers().location).toMatch(
      /^(https?:\/\/[^/]+)?\/docs\/v1\.2\?a=1$/,
    );

    const dataResponse = await request.get(
      `/_next/data/${buildId}/docs/v1.2/.json`,
      { maxRedirects: 0 },
    );
    expect(dataResponse.status()).toBe(308);
    expect(dataResponse.headers().location).toMatch(
      /^(https?:\/\/[^/]+)?\/docs\/v1\.2$/,
    );
  });
});
