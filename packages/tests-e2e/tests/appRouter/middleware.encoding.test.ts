import { expect, test } from "@playwright/test";

// The proxy answers 401 when the pathname is `/methods/get/dynamic-segments/protected`.
// Next.js decodes the route params: every encoding of `protected` selects the same slug.
// The encoded unreserved characters are decoded before the request is routed.
test.describe("Middleware pathname encoding", () => {
  test("the pathname check applies to the canonical pathname", async ({
    request,
  }) => {
    const response = await request.get(
      "/methods/get/dynamic-segments/protected",
    );

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  for (const slug of [
    "prot%65cted",
    "%70rotected",
    "protecte%64",
    "%70%72%6F%74%65%63%74%65%64",
    "%70%72%6f%74%65%63%74%65%64",
  ]) {
    test(`the pathname check applies to the encoded segment ${slug}`, async ({
      request,
    }) => {
      const response = await request.get(
        `/methods/get/dynamic-segments/${slug}`,
      );

      expect(response.status()).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    });
  }

  test("an encoded segment still reaches the route handler", async ({
    request,
  }) => {
    const response = await request.get(
      "/methods/get/dynamic-segments/this-%69s-a-slug",
    );

    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ slug: "this-is-a-slug" });
  });

  test("an encoded `%` is not decoded twice", async ({ request }) => {
    const response = await request.get(
      "/methods/get/dynamic-segments/prot%2565cted",
    );

    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ slug: "prot%65cted" });
  });

  test("an encoded reserved character is not decoded before routing", async ({
    request,
  }) => {
    const response = await request.get(
      "/methods/get/dynamic-segments/protected%2Fpage",
    );

    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ slug: "protected/page" });
  });

  // A pathname with a `%` that does not start an escape is routed as received,
  // Next.js then fails to decode the route param.
  for (const slug of ["prot%65cted%ZZ", "prot%65cted%"]) {
    test(`a malformed segment ${slug} does not reach the route handler`, async ({
      request,
    }) => {
      const response = await request.get(
        `/methods/get/dynamic-segments/${slug}`,
      );

      expect(response.status()).toBe(400);
    });
  }
});
