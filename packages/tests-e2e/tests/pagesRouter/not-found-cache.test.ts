import { type APIRequestContext, expect, test } from "@playwright/test";

/**
 * Returns a key that is not found until `delayMs` from now, and found after.
 *
 * See `isFoundKey` in the pages-router example.
 *
 * @param delayMs The time before the key is found.
 * @return The key, unique to the test run.
 */
function untilKey(delayMs: number): { key: string; foundAt: number } {
  const foundAt = Date.now() + delayMs;
  return {
    key: `until-${foundAt}-${Math.random().toString(36).slice(2)}`,
    foundAt,
  };
}

/**
 * Waits until `time`.
 *
 * @param time The time to wait for, in ms since the epoch.
 */
async function waitUntil(time: number) {
  await new Promise((resolve) =>
    setTimeout(resolve, Math.max(0, time - Date.now())),
  );
}

/**
 * Returns the status, the cache status and the test id of a page.
 *
 * @param request The request context.
 * @param path The path of the page.
 * @return e.g. `404 HIT not-found`.
 */
async function getPageStatus(request: APIRequestContext, path: string) {
  const res = await request.get(path);
  const testId = /data-testid="([^"]+)"/.exec(await res.text())?.[1];
  return `${res.status()} ${res.headers()["x-nextjs-cache"]} ${testId}`;
}

test("caches `notFound: true` returned by `getStaticProps`", async ({
  request,
}) => {
  const home = await request.get("/");
  const buildId = /"buildId":"([^"]+)"/.exec(await home.text())?.[1];
  expect(buildId).toBeTruthy();

  // `/revalidate/[key]` uses `fallback: "blocking"` and returns `notFound: true` for unknown keys.
  // A random key makes sure that the entry is not cached by a previous run.
  const key = `missing-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const dataPath = `/_next/data/${buildId}/en/revalidate/${key}.json`;

  const first = await request.get(dataPath);
  expect(first.status()).toBe(404);
  expect(first.headers()["x-nextjs-cache"]).toBe("MISS");
  expect(await first.json()).toEqual({ notFound: true });

  // The not found result is served from the cache without running `getStaticProps` again.
  // The response can be sent before the entry is written: poll until it is a cache hit.
  await expect
    .poll(
      async () => {
        const res = await request.get(dataPath);
        return `${res.status()} ${res.headers()["x-nextjs-cache"]} ${await res.text()}`;
      },
      { timeout: 10_000 },
    )
    .toBe('404 HIT {"notFound":true}');

  expect(await getPageStatus(request, `/revalidate/${key}/`)).toBe(
    "404 HIT not-found",
  );
});

// The custom `/404` page also uses `getStaticProps`, and sets `x-nextjs-cache` again on the
// response: the status of the requested page must be kept for the revalidation to be queued.
test("revalidates a stale cached not found page in the background", async ({
  request,
}) => {
  test.setTimeout(60_000);
  // `/not-found-cache/[key]` returns `notFound: true, revalidate: 1` until the key is found.
  const { key, foundAt } = untilKey(10_000);
  const path = `/not-found-cache/${key}/`;

  expect(await getPageStatus(request, path)).toBe("404 MISS not-found");

  await expect
    .poll(() => getPageStatus(request, path), { timeout: 8_000 })
    .toBe("404 STALE not-found");

  // Each stale request queues a revalidation, which renders the page once the key is found.
  await waitUntil(foundAt);
  await expect
    .poll(() => getPageStatus(request, path), { timeout: 30_000 })
    .toMatch(/^200 (STALE|HIT) record$/);
});

// Without `revalidate`, a cached not found page is only updated by an on demand revalidation.
test("res.revalidate renders a cached not found page again", async ({
  request,
}) => {
  test.setTimeout(60_000);
  // `/revalidate/[key]` returns `notFound: true` without `revalidate` until the key is found.
  const { key, foundAt } = untilKey(5_000);
  const path = `/revalidate/${key}/`;

  expect(await getPageStatus(request, path)).toBe("404 MISS not-found");
  await expect
    .poll(() => getPageStatus(request, path), { timeout: 10_000 })
    .toBe("404 HIT not-found");

  await waitUntil(foundAt);
  expect(await getPageStatus(request, path)).toBe("404 HIT not-found");

  const res = await request.post(`/api/revalidate?key=${key}`);
  expect(res.ok(), await res.text()).toBe(true);

  expect(await getPageStatus(request, path)).toBe("200 HIT updated-at");
});
