import { expect, test } from "@playwright/test";

test("Server Actions", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Server Actions" }).click();

  await page.waitForURL("/server-actions");
  let el = page.getByText("Song: I'm never gonna give you up");
  await expect(el).not.toBeVisible();

  await page.getByRole("button", { name: "Fire Server Actions" }).click();
  el = page.getByText("Song: I'm never gonna give you up");
  await expect(el).toBeVisible();

  // Reload page
  await page.reload();
  el = page.getByText("Song: I'm never gonna give you up");
  await expect(el).not.toBeVisible();
  await page.getByRole("button", { name: "Fire Server Actions" }).click();
  el = page.getByText("Song: I'm never gonna give you up");
  await expect(el).toBeVisible();
});

// A form submitted before hydration or with JavaScript disabled is a multipart POST
// whose server action id is in the body, not in the `next-action` header. This app
// runs with `dangerous.enableCacheInterception` and /server-actions is prerendered,
// so the POST must reach NextServer instead of being answered with the cached page.
test.describe("Server Actions without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("form action runs on a prerendered page", async ({ page }) => {
    const response = await page.goto("/server-actions");
    expect(response?.headers()["x-opennext-cache"]).toEqual("HIT");

    await page.getByRole("textbox", { name: "Query" }).fill("e2etest");
    await page.getByRole("button", { name: "Submit Form Action" }).click();

    // The action redirects, the cached page would leave us on /server-actions
    await expect(page).toHaveURL("/search-query?searchParams=e2etest");
    await expect(
      page.getByText("Search Params via Props: e2etest"),
    ).toBeVisible();
  });
});

// A Server Action posted to a page that does not bundle it is forwarded by Next to the page that does.
// The forwarded request targets the route pattern of that page (i.e. `/server-actions/forwarded/[id]/edit`).
for (const { name, editPath, backPath, heading, saved } of [
  {
    name: "a dynamic route",
    editPath: "/server-actions/forwarded/1/edit",
    backPath: "/server-actions/forwarded/1",
    heading: "Item 1",
    saved: "Saved draft of item 1: hello",
  },
  {
    // `/server-actions/forwarded/catch-all/[id]` takes the paths with one segment
    name: "a catch-all route with a dynamic sibling",
    editPath: "/server-actions/forwarded/catch-all/1/edit",
    backPath: "/server-actions/forwarded/catch-all/1",
    heading: "Doc 1",
    saved: "Saved draft of doc 1/edit: hello",
  },
  {
    // `dynamicParams = false`, the forwarded path is not prerendered
    name: "a route serving only prerendered params",
    editPath: "/server-actions/forwarded/static/1/edit",
    backPath: "/server-actions/forwarded/1",
    heading: "Item 1",
    saved: "Saved draft of static item 1: hello",
  },
]) {
  test(`Server Action forwarded to ${name}`, async ({ page }) => {
    await page.goto(editPath);
    await page.getByRole("textbox", { name: "Draft" }).fill("hello");

    // The editor saves the draft when it unmounts, the action is posted to the next page.
    const responsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.request().headers()["next-action"] !== undefined,
    );
    await page.getByRole("link", { name: "Back" }).click();
    await page.waitForURL(backPath);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();

    const response = await responsePromise;
    expect(new URL(response.url()).pathname).toBe(backPath);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/x-component");
    expect(await response.text()).toContain(saved);
  });
}
