import { expect, test } from "@playwright/test";

// With `trailingSlash`, a data request (`/_next/data/<buildId>/<path>.json`) is routed like `<path>/`, whatever the
// route type. The middleware must see the same pathname for both, or a check on the exact pathname can be bypassed.
test.describe("middleware pathname of data requests", () => {
  // The reference CloudFront distribution only allows GET, HEAD and OPTIONS on the `api/*` and `_next/data/*`
  // behaviors: a POST gets a 403 from CloudFront without reaching OpenNext.
  const POST_SKIP_REASON =
    "POST requests to api/* and _next/data/* are rejected by the deployed CloudFront distribution";
  const isDeployed = (baseURL?: string) =>
    !(baseURL ?? "").startsWith("http://localhost");

  let buildId: string;

  test.beforeAll(async ({ request }) => {
    const html = await (await request.get("/pages_ssr/")).text();
    const match = /"buildId":"([^"]+)"/.exec(html);
    expect(match).not.toBeNull();
    buildId = match![1];
  });

  for (const [method, path, data, kind] of [
    ["GET", "/pages_ssr/", "pages_ssr.json", "a Pages Router page"],
    ["GET", "/ssr/", "ssr.json", "an App Router page"],
    ["GET", "/api/host/", "api/host.json", "a Route Handler"],
    ["GET", "/api/hello/", "api/hello.json", "a Pages Router API route"],
    ["POST", "/api/hello/", "api/hello.json", "a Pages Router API route"],
  ]) {
    test(`the middleware sees ${path} for a ${method} data request to ${kind}`, async ({
      request,
      baseURL,
    }) => {
      test.skip(method === "POST" && isDeployed(baseURL), POST_SKIP_REASON);

      const response = await request.fetch(path, { method, maxRedirects: 0 });
      expect(response.headers()["x-test-pathname"]).toBe(path);

      const dataResponse = await request.fetch(
        `/_next/data/${buildId}/${data}`,
        { method, maxRedirects: 0 },
      );
      expect(dataResponse.headers()["x-test-pathname"]).toBe(path);
    });
  }

  test("the middleware sees /server-action-form/ for a data request calling a Server Action", async ({
    request,
    baseURL,
  }) => {
    test.skip(isDeployed(baseURL), POST_SKIP_REASON);

    const path = "/server-action-form/";
    const html = await (await request.get(path)).text();
    const match = /\$ACTION_ID_([0-9a-f]+)/.exec(html);
    expect(match).not.toBeNull();
    const options = {
      method: "POST",
      maxRedirects: 0,
      headers: {
        "next-action": match![1],
        "content-type": "text/plain;charset=UTF-8",
        accept: "text/x-component",
      },
      data: "[]",
    };

    const response = await request.fetch(path, options);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toMatch(/text\/x-component/);
    expect(response.headers()["x-test-pathname"]).toBe(path);

    const dataResponse = await request.fetch(
      `/_next/data/${buildId}/server-action-form.json`,
      options,
    );
    expect(dataResponse.headers()["x-test-pathname"]).toBe(path);
  });
});
