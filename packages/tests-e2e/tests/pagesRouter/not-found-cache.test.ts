import { expect, test } from "@playwright/test";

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

  const html = await request.get(`/revalidate/${key}/`);
  expect(html.status()).toBe(404);
  expect(html.headers()["x-nextjs-cache"]).toBe("HIT");
});
