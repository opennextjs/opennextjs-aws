import {
  NextConfig,
  RoutesManifest,
} from "@opennextjs/aws/adapters/config/index.js";
import {
  fixDataPage,
  getCompiledRegExp,
  getNextConfigHeaders,
  handleAllRewrites,
  handleFallbackFalse,
  handleRedirects,
  handleRewrites,
} from "@opennextjs/aws/core/routing/matcher.js";
import { convertFromQueryString } from "@opennextjs/aws/core/routing/util.js";
import type {
  PrerenderManifest,
  RouteHas,
} from "@opennextjs/aws/types/next-types.js";
import type { InternalEvent } from "@opennextjs/aws/types/open-next.js";
import { vi } from "vitest";

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  NextConfig: {},
  AppPathRoutesManifest: {
    "/api/app/route": "/api/app",
    "/app/page": "/app",
    "/catchAll/[...slug]/page": "/catchAll/[...slug]",
    "/optional/[[...slug]]/page": "/optional/[[...slug]]",
    "/page/[...all]/page": "/page/[...all]",
  },
  RoutesManifest: {
    version: 3,
    pages404: true,
    caseSensitive: false,
    basePath: "",
    locales: [],
    redirects: [],
    headers: [],
    routes: {
      dynamic: [
        {
          page: "/catchAll/[...slug]",
          regex: "^/catchAll/(.+?)(?:/)?$",
          routeKeys: {
            nxtPslug: "nxtPslug",
          },
          namedRegex: "^/catchAll/(?<nxtPslug>.+?)(?:/)?$",
        },
        {
          page: "/optional/[[...slug]]",
          regex: "^/optional(?:/(.+?))?(?:/)?$",
          routeKeys: {
            nxtPslug: "nxtPslug",
          },
          namedRegex: "^/optional(?:/(?<nxtPslug>.+?))?(?:/)?$",
        },
        {
          page: "/page/catchAll/[...slug]",
          regex: "^/page/catchAll/(.+?)(?:/)?$",
          routeKeys: {
            nxtPslug: "nxtPslug",
          },
          namedRegex: "^/page/catchAll/(?<nxtPslug>.+?)(?:/)?$",
        },
        {
          page: "/page/[slug]",
          regex: "^/page/([^/]+?)(?:/)?$",
          routeKeys: {
            nxtPslug: "nxtPslug",
          },
          namedRegex: "^/page/(?<nxtPslug>[^/]+?)(?:/)?$",
        },
        {
          page: "/page/[...all]",
          regex: "^/page/(.+?)(?:/)?$",
          routeKeys: {
            nxtPall: "nxtPall",
          },
          namedRegex: "^/page/(?<nxtPall>.+?)(?:/)?$",
        },
      ],
      static: [
        {
          page: "/app",
          regex: "^/app(?:/)?$",
          routeKeys: {},
          namedRegex: "^/app(?:/)?$",
        },
        {
          page: "/page",
          regex: "^/page(?:/)?$",
          routeKeys: {},
          namedRegex: "^/page(?:/)?$",
        },
        {
          page: "/page/catchAll/static",
          regex: "^/page/catchAll/static(?:/)?$",
          routeKeys: {},
          namedRegex: "^/page/catchAll/static(?:/)?$",
        },
      ],
    },
  },
  PagesManifest: {
    "/_app": "pages/_app.js",
    "/_document": "pages/_document.js",
    "/_error": "pages/_error.js",
    "/404": "pages/404.html",
  },
}));

vi.mock(
  "@opennextjs/aws/core/routing/i18n/index.js",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@opennextjs/aws/core/routing/i18n/index.js")
    >()),
    localizePath: (event: InternalEvent) => event.rawPath,
    handleLocaleRedirect: (_event: InternalEvent) => false,
  }),
);

type PartialEvent = Partial<
  Omit<InternalEvent, "body" | "rawPath" | "query">
> & { body?: string };

function createEvent(event: PartialEvent): InternalEvent {
  const url = event.url ?? "https://on/";
  const { pathname, search } = new URL(url);
  return {
    type: "core",
    method: event.method ?? "GET",
    rawPath: pathname,
    url: event.url ?? "/",
    body: Buffer.from(event.body ?? ""),
    headers: event.headers ?? {},
    query: convertFromQueryString(search.slice(1)),
    cookies: event.cookies ?? {},
    remoteAddress: event.remoteAddress ?? "::1",
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  NextConfig.basePath = undefined;
  NextConfig.trailingSlash = undefined;
  NextConfig.skipTrailingSlashRedirect = undefined;
});

describe("getNextConfigHeaders", () => {
  it("should return empty object for undefined configHeaders", () => {
    const event = createEvent({});
    const result = getNextConfigHeaders(event);

    expect(result).toEqual({});
  });

  it("should return empty object for empty configHeaders", () => {
    const event = createEvent({});
    const result = getNextConfigHeaders(event, []);

    expect(result).toEqual({});
  });

  it("should return request headers for matching / route", () => {
    const event = createEvent({
      url: "https://on/",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/",
        regex: "^/$",
        headers: [
          {
            key: "foo",
            value: "bar",
          },
        ],
      },
    ]);

    expect(result).toEqual({
      foo: "bar",
    });
  });

  it("should lowercase header names", () => {
    const event = createEvent({
      url: "https://on/",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/",
        regex: "^/$",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'self'" },
        ],
      },
    ]);

    expect(result).toEqual({
      "content-security-policy": "default-src 'self'",
    });
  });

  it("should keep the value of the last matching route when names only differ by case", () => {
    const event = createEvent({
      url: "https://on/",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/",
        regex: "^/$",
        headers: [{ key: "X-Foo", value: "first" }],
      },
      {
        source: "/",
        regex: "^/$",
        headers: [{ key: "x-foo", value: "second" }],
      },
      {
        source: "/",
        regex: "^/$",
        headers: [{ key: "x-bar", value: "first" }],
      },
      {
        source: "/",
        regex: "^/$",
        headers: [{ key: "X-BAR", value: "second" }],
      },
    ]);

    expect(result).toEqual({ "x-foo": "second", "x-bar": "second" });
  });

  it("should keep every `Set-Cookie` header of the matching routes, in order", () => {
    const event = createEvent({
      url: "https://on/",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/",
        regex: "^/$",
        headers: [
          { key: "Set-Cookie", value: "first=1; Path=/" },
          { key: "X-Foo", value: "bar" },
          { key: "set-cookie", value: "second=2; Path=/" },
        ],
      },
      {
        source: "/:path*",
        regex: "^(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
        headers: [{ key: "SET-COOKIE", value: "third=3; Path=/" }],
      },
    ]);

    expect(result).toEqual({
      "set-cookie": ["first=1; Path=/", "second=2; Path=/", "third=3; Path=/"],
      "x-foo": "bar",
    });
  });

  it("should return empty request headers for matching / route with empty headers", () => {
    const event = createEvent({
      url: "https://on/",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/",
        regex: "^/$",
        headers: [],
      },
    ]);

    expect(result).toEqual({});
  });

  it("should return request headers for matching /* route", () => {
    const event = createEvent({
      url: "https://on/hello-world",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/(.*)",
        regex: "^(?:/(.*))(?:/)?$",
        headers: [
          {
            key: "foo",
            value: "bar",
          },
          {
            key: "hello",
            value: "world",
          },
        ],
      },
    ]);

    expect(result).toEqual({
      foo: "bar",
      hello: "world",
    });
  });

  it("should return request headers for matching /* route with has condition", () => {
    const event = createEvent({
      url: "https://on/hello-world",
      cookies: {
        match: "true",
      },
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/(.*)",
        regex: "^(?:/(.*))(?:/)?$",
        headers: [
          {
            key: "foo",
            value: "bar",
          },
        ],
        has: [{ type: "cookie", key: "match" }],
      },
    ]);

    expect(result).toEqual({
      foo: "bar",
    });
  });

  it.each([
    {
      name: "header",
      event: { headers: { "x-forwarded-proto": "https" } },
      has: {
        type: "header",
        key: "x-forwarded-proto",
        value: "http",
      },
    },
    {
      name: "cookie",
      event: { cookies: { protocol: "https" } },
      has: { type: "cookie", key: "protocol", value: "http" },
    },
    {
      name: "query",
      event: { url: "https://on/hello-world?protocol=https" },
      has: { type: "query", key: "protocol", value: "http" },
    },
    {
      name: "host",
      event: { headers: { host: "not-on.example" } },
      has: { type: "host", value: "on.example" },
    },
  ] satisfies {
    name: string;
    event: PartialEvent;
    has: RouteHas;
  }[])("should require an exact $name value match", ({ event, has }) => {
    const result = getNextConfigHeaders(createEvent(event), [
      {
        source: "/(.*)",
        regex: "^(?:/(.*))(?:/)?$",
        headers: [{ key: "foo", value: "bar" }],
        has: [has],
      },
    ]);

    expect(result).toEqual({});
  });

  it("should not match an absent value-less query condition", () => {
    const event = createEvent({
      url: "https://on/hello-world",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/(.*)",
        regex: "^(?:/(.*))(?:/)?$",
        headers: [{ key: "x-robots-tag", value: "noindex" }],
        has: [{ type: "query", key: "preview" }],
      },
    ]);

    expect(result).toEqual({});
  });

  it("should match a present value-less query condition", () => {
    const event = createEvent({
      url: "https://on/hello-world?preview=1",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/(.*)",
        regex: "^(?:/(.*))(?:/)?$",
        headers: [{ key: "x-robots-tag", value: "noindex" }],
        has: [{ type: "query", key: "preview" }],
      },
    ]);

    expect(result).toEqual({ "x-robots-tag": "noindex" });
  });

  // Next.js checks whether the repeated query parameter is present before
  // matching its final value. https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L92-L115
  it.each([
    { value: undefined, matches: true },
    { value: ".*", matches: true },
    { value: ".+", matches: false },
  ])(
    "should match a repeated query ending empty against $value",
    ({ value, matches }) => {
      const event = createEvent({
        url: "https://on/hello-world?preview=1&preview=",
      });

      const result = getNextConfigHeaders(event, [
        {
          source: "/(.*)",
          regex: "^(?:/(.*))(?:/)?$",
          headers: [{ key: "x-robots-tag", value: "noindex" }],
          has: [{ type: "query", key: "preview", value }],
        },
      ]);

      expect(result).toEqual(matches ? { "x-robots-tag": "noindex" } : {});
    },
  );

  it("should return request headers for matching /* route with missing condition", () => {
    const event = createEvent({
      url: "https://on/hello-world",
      cookies: {
        match: "true",
      },
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/(.*)",
        regex: "^(?:/(.*))(?:/)?$",
        headers: [
          {
            key: "foo",
            value: "bar",
          },
        ],
        missing: [{ type: "cookie", key: "missing" }],
      },
    ]);

    expect(result).toEqual({
      foo: "bar",
    });
  });

  it("should return request headers for matching /* route with has and missing condition", () => {
    const event = createEvent({
      url: "https://on/hello-world",
      cookies: {
        match: "true",
      },
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/(.*)",
        regex: "^(?:/(.*))(?:/)?$",
        headers: [
          {
            key: "foo",
            value: "bar",
          },
        ],
        has: [{ type: "cookie", key: "match" }],
        missing: [{ type: "cookie", key: "missing" }],
      },
    ]);

    expect(result).toEqual({
      foo: "bar",
    });
  });

  // Next.js merges successful condition parameters into source parameters
  // before compiling configured header keys and values.
  // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/server/lib/router-utils/resolve-routes.ts#L400-L414
  // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/server/lib/router-utils/resolve-routes.ts#L841-L860
  it("should interpolate named and value-less conditions in header keys and values", () => {
    const event = createEvent({
      url: "https://on/headers?tenant=alpha&my-query=beta&items=one&items=two",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/headers",
        regex: "^/headers(?:/)?$",
        has: [
          {
            type: "query",
            key: "tenant",
            value: "(?<tenant>.*)",
          },
          { type: "query", key: "my-query" },
          { type: "query", key: "items" },
        ],
        headers: [
          { key: "x-:tenant", value: ":myquery" },
          { key: "x-items", value: ":items*" },
          {
            key: "x-url",
            value: "https://example.com/path?tenant=:tenant&next=(literal)+*",
          },
          { key: "x-literal", value: "urn:test:(literal)+*" },
        ],
      },
    ]);

    expect(result).toEqual({
      "x-alpha": "beta",
      "x-items": "one/two",
      "x-url": "https://example.com/path?tenant=alpha&next=(literal)+*",
      "x-literal": "urn:test:(literal)+*",
    });
  });

  it("should let a condition parameter override a source parameter in headers", () => {
    const event = createEvent({
      url: "https://on/headers/from-source?tenant=condition",
    });

    const result = getNextConfigHeaders(event, [
      {
        source: "/headers/:value",
        regex: "^/headers(?:/([^/]+?))(?:/)?$",
        has: [
          {
            type: "query",
            key: "tenant",
            value: "(?<value>.*)",
          },
        ],
        missing: [
          {
            type: "query",
            key: "blocked",
            value: "(?<value>.*)",
          },
        ],
        headers: [{ key: "x-value", value: ":value" }],
      },
    ]);

    expect(result).toEqual({ "x-value": "condition" });
  });

  it.todo(
    "should exercise the error scenario: 'Error matching header <key> with value <value>'",
  );
});

describe("compiled regular expressions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should compile a configured pattern only once across requests", () => {
    const regExpSpy = vi.spyOn(globalThis, "RegExp");
    const event = createEvent({
      url: "https://opennext.js.org/compiled-once",
      headers: { "x-compiled": "yes" },
    });
    const headers = [
      {
        source: "/compiled-once",
        regex: "^/compiled-once(?:/)?$",
        headers: [{ key: "foo", value: ":flag" }],
        has: [
          {
            type: "header",
            key: "x-compiled",
            value: "(?<flag>yes)",
          } satisfies RouteHas,
        ],
      },
    ];

    const first = getNextConfigHeaders(event, headers);
    const second = getNextConfigHeaders(event, headers);

    const compiledPatterns = regExpSpy.mock.calls.map(([pattern]) => pattern);
    expect(first).toEqual({ foo: "yes" });
    expect(second).toEqual({ foo: "yes" });
    expect(
      compiledPatterns.filter((p) => p === "^/compiled-once(?:/)?$"),
    ).toHaveLength(1);
    expect(compiledPatterns.filter((p) => p === "^(?<flag>yes)$")).toHaveLength(
      1,
    );
  });

  it.each(["g", "y"])(
    "should reset lastIndex of a shared expression with the %s flag",
    (flags) => {
      const regExp = getCompiledRegExp("a", flags);
      expect(regExp.test("aa")).toBe(true);
      expect(regExp.lastIndex).toBe(1);

      const sameRegExp = getCompiledRegExp("a", flags);

      expect(sameRegExp).toBe(regExp);
      expect(sameRegExp.lastIndex).toBe(0);
    },
  );
});

describe("handleRedirects", () => {
  it("should redirect repeated slashes", () => {
    const event = createEvent({
      url: "https://on/api-route//foo",
    });

    const result = handleRedirects(event, []);

    expect(result.statusCode).toEqual(308);
    expect(result.headers.Location).toEqual("https://on/api-route/foo");
  });

  it("should redirect trailing slash by default", () => {
    const event = createEvent({
      url: "https://on/api-route/",
    });

    const result = handleRedirects(event, []);

    expect(result.statusCode).toEqual(308);
    expect(result.headers.Location).toEqual("https://on/api-route");
  });

  describe("API routes", () => {
    it.each(["https://on/api/admin/", "https://on/api/"])(
      "should remove the trailing slash of %s like Next.js",
      (url) => {
        NextConfig.trailingSlash = false;
        NextConfig.skipTrailingSlashRedirect = false;
        const event = createEvent({ url });

        const result = handleRedirects(event, []);

        expect(result?.statusCode).toEqual(308);
        expect(result?.headers.Location).toEqual(url.replace(/\/$/, ""));
      },
    );

    it("should keep the query when removing the trailing slash", () => {
      NextConfig.trailingSlash = false;
      NextConfig.skipTrailingSlashRedirect = false;
      const event = createEvent({ url: "https://on/api/admin/?a=1" });

      const result = handleRedirects(event, []);

      expect(result?.statusCode).toEqual(308);
      expect(result?.headers.Location).toEqual("https://on/api/admin?a=1");
    });

    it("should keep a query with a question mark when removing the trailing slash", () => {
      NextConfig.trailingSlash = false;
      NextConfig.skipTrailingSlashRedirect = false;
      const event = createEvent({
        url: "https://on/api/admin/?next=/a?b=1&c=2",
      });

      const result = handleRedirects(event, []);

      expect(result?.statusCode).toEqual(308);
      expect(result?.headers.Location).toEqual(
        "https://on/api/admin?next=/a?b=1&c=2",
      );
    });

    it("should add the trailing slash with trailingSlash: true like Next.js", () => {
      NextConfig.trailingSlash = true;
      NextConfig.skipTrailingSlashRedirect = false;
      const event = createEvent({ url: "https://on/api/admin" });

      const result = handleRedirects(event, []);

      expect(result?.statusCode).toEqual(308);
      expect(result?.headers.Location).toEqual("https://on/api/admin/");
    });

    it.each(["https://on/api/admin", "https://on/page"])(
      "should add the trailing slash of %s with a client supplied __nextDataReq like Next.js",
      (url) => {
        NextConfig.trailingSlash = true;
        NextConfig.skipTrailingSlashRedirect = false;
        const event = createEvent({ url: `${url}?__nextDataReq=1` });

        const result = handleRedirects(event, []);

        expect(result?.statusCode).toEqual(308);
        expect(result?.headers.Location).toEqual(`${url}/?__nextDataReq=1`);
      },
    );

    it("should not redirect data requests with trailingSlash: true like Next.js", () => {
      NextConfig.trailingSlash = true;
      NextConfig.skipTrailingSlashRedirect = false;
      const event = fixDataPage(
        createEvent({ url: "https://on/_next/data/abc/page.json" }),
        "abc",
      ) as InternalEvent;

      expect(event.rawPath).toEqual("/page/");
      expect(handleRedirects(event, [])).toBeUndefined();
    });

    it.each([
      ["https://on/_next/data/abc/index.json", undefined],
      ["https://on/base/_next/data/abc/index.json", "/base"],
    ])(
      "should not redirect the data request %s for the index without trailingSlash",
      (url, basePath) => {
        NextConfig.trailingSlash = false;
        NextConfig.skipTrailingSlashRedirect = false;
        NextConfig.basePath = basePath;
        const event = fixDataPage(createEvent({ url }), "abc") as InternalEvent;

        expect(handleRedirects(event, [])).toBeUndefined();
      },
    );

    it.each([
      ["https://on/_next/data/abc/page/.json", "https://on/page"],
      ["https://on/_next/data/abc/page/.json?a=1", "https://on/page?a=1"],
      [
        "https://on/_next/data/abc/page/.json?a=1&__nextDataReq=1",
        "https://on/page?a=1",
      ],
    ])(
      "should redirect the data request %s to the page without __nextDataReq like Next.js",
      (url, location) => {
        NextConfig.trailingSlash = false;
        NextConfig.skipTrailingSlashRedirect = false;
        const event = fixDataPage(createEvent({ url }), "abc") as InternalEvent;

        const result = handleRedirects(event, []);

        expect(result?.statusCode).toEqual(308);
        expect(result?.headers.Location).toEqual(location);
      },
    );

    it("should keep a client supplied __nextDataReq when redirecting a page", () => {
      NextConfig.trailingSlash = false;
      NextConfig.skipTrailingSlashRedirect = false;
      const event = createEvent({ url: "https://on/page/?__nextDataReq=1" });

      const result = handleRedirects(event, []);

      expect(result?.statusCode).toEqual(308);
      expect(result?.headers.Location).toEqual(
        "https://on/page?__nextDataReq=1",
      );
    });

    it("should not redirect the canonical pathname", () => {
      NextConfig.trailingSlash = false;
      NextConfig.skipTrailingSlashRedirect = false;
      const event = createEvent({ url: "https://on/api/admin" });

      expect(handleRedirects(event, [])).toBeUndefined();
    });

    it("should not redirect when skipTrailingSlashRedirect is true", () => {
      NextConfig.trailingSlash = false;
      NextConfig.skipTrailingSlashRedirect = true;
      const event = createEvent({ url: "https://on/api/admin/" });

      expect(handleRedirects(event, [])).toBeUndefined();
    });
  });

  // With `trailingSlash`, the canonical path of a file-like last segment has no trailing slash.
  // https://github.com/vercel/next.js/blob/324b297/packages/next/src/lib/load-custom-routes.ts#L791-L849
  describe("file-like paths with trailingSlash", () => {
    beforeEach(() => {
      NextConfig.trailingSlash = true;
      NextConfig.skipTrailingSlashRedirect = false;
    });

    it.each([
      ["https://on/docs/v1.2/", "https://on/docs/v1.2"],
      ["https://on/docs/v1.2/?a=1", "https://on/docs/v1.2?a=1"],
      ["https://on/nl/files/report.pdf/", "https://on/nl/files/report.pdf"],
      ["https://on/api/data.json/", "https://on/api/data.json"],
      [
        "https://on/files/report.pdf/?__nextDataReq=1",
        "https://on/files/report.pdf?__nextDataReq=1",
      ],
      ["https://on/a~.txt/", "https://on/a~.txt"],
      [
        "https://on/.well-known/apple.json/",
        "https://on/.well-known/apple.json",
      ],
    ])("should remove the trailing slash of %s", (url, location) => {
      const result = handleRedirects(createEvent({ url }), []);

      expect(result?.statusCode).toEqual(308);
      expect(result?.headers.Location).toEqual(location);
    });

    // Next.js redirects neither `/.env` nor `/.env/`: every path keeps a single canonical form
    it.each([
      ["https://on/.env", "https://on/.env/"],
      ["https://on/a.b-c", "https://on/a.b-c/"],
    ])("should add a trailing slash to %s", (url, location) => {
      const result = handleRedirects(createEvent({ url }), []);

      expect(result?.statusCode).toEqual(308);
      expect(result?.headers.Location).toEqual(location);
    });

    it.each([
      "https://on/docs/v1.2",
      "https://on/a~.txt",
      "https://on/a.b/c/",
      "https://on/",
    ])("should not redirect %s", (url) => {
      expect(handleRedirects(createEvent({ url }), [])).toBeUndefined();
    });

    it.each([
      ["https://on/_next/data/abc/docs/v1.2/.json", "https://on/docs/v1.2"],
      [
        "https://on/_next/data/abc/docs/v1.2/.json?a=1",
        "https://on/docs/v1.2?a=1",
      ],
    ])(
      "should redirect the data request %s to the page without __nextDataReq",
      (url, location) => {
        const event = fixDataPage(createEvent({ url }), "abc") as InternalEvent;

        const result = handleRedirects(event, []);

        expect(result?.statusCode).toEqual(308);
        expect(result?.headers.Location).toEqual(location);
      },
    );

    it("should not redirect when skipTrailingSlashRedirect is true", () => {
      NextConfig.skipTrailingSlashRedirect = true;

      expect(
        handleRedirects(createEvent({ url: "https://on/docs/v1.2/" }), []),
      ).toBeUndefined();
    });
  });

  it("should not redirect trailing slash when skipTrailingSlashRedirect is true", () => {
    const event = createEvent({
      url: "https://on/api-route/",
    });

    NextConfig.skipTrailingSlashRedirect = true;
    const result = handleRedirects(event, []);

    expect(result).toBeUndefined();
  });

  it("should redirect matching path", () => {
    const event = createEvent({
      url: "https://on/api-route",
    });

    const result = handleRedirects(event, [
      {
        source: "/:path+",
        destination: "/new/:path+",
        locale: false,
        statusCode: 308,
        regex: "^(?!/_next)(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))(?:/)?$",
      },
    ]);

    expect(result.headers.Location).toBe("https://on/new/api-route");
  });

  it("should redirect matching nested path", () => {
    const event = createEvent({
      url: "https://on/api-route/secret",
    });

    const result = handleRedirects(event, [
      {
        source: "/:path+",
        destination: "/new/:path+",
        locale: false,
        statusCode: 308,
        regex: "^(?!/_next)(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))(?:/)?$",
      },
    ]);

    expect(result.headers.Location).toBe("https://on/new/api-route/secret");
  });

  // Next.js compiles an empty optional catch-all instead of leaving the token
  // in the destination. https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L254-L264
  it.each([
    {
      destination: "https://example.com/:path*",
      location: "https://example.com/",
    },
    {
      destination: "https://example.com/:path*#section",
      location: "https://example.com/#section",
    },
  ])(
    "should redirect an empty optional catch-all to $location",
    ({ destination, location }) => {
      const event = createEvent({
        url: "https://on/",
      });

      const result = handleRedirects(event, [
        {
          source: "/:path*",
          destination,
          locale: false,
          statusCode: 308,
          regex: "^(?!/_next)(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
        },
      ]);

      expect(result.headers.Location).toBe(location);
    },
  );

  it("should not redirect unmatched path", () => {
    const event = createEvent({
      url: "https://on/api-route",
    });

    const result = handleRedirects(event, [
      {
        source: "/foo/",
        destination: "/bar",
        locale: false,
        statusCode: 307,
        regex: "^(?!/_next)/foo/(?:/)?$",
      },
    ]);

    expect(result).toBeUndefined();
  });

  it("should redirect with + character and query string", () => {
    const event = createEvent({
      url: "https://on/foo",
    });

    const result = handleRedirects(event, [
      {
        source: "/foo",
        destination: "/search?bar=hello+world&baz=new%2C+earth",
        locale: false,
        statusCode: 308,
        regex: "^(?!/_next)/foo(?:/)?$",
      },
    ]);

    expect(result.statusCode).toEqual(308);
    expect(result.headers.Location).toEqual(
      "https://on/search?bar=hello+world&baz=new%2C+earth",
    );
  });

  it.each([
    {
      destination: "/search?q=a%3Db#section",
      location: "https://on/search?q=a%3Db#section",
    },
    {
      destination: "https://external.com/search?q=a%3Db#section",
      location: "https://external.com/search?q=a%3Db#section",
    },
  ])(
    "should preserve the fragment when redirecting to $destination",
    ({ destination, location }) => {
      const event = createEvent({
        url: "https://on/foo",
      });

      const result = handleRedirects(event, [
        {
          source: "/foo",
          destination,
          locale: false,
          statusCode: 308,
          regex: "^(?!/_next)/foo(?:/)?$",
        },
      ]);

      expect(result.headers.Location).toBe(location);
    },
  );

  // For reference https://github.com/opennextjs/opennextjs-aws/issues/1217
  it("should redirect to the root with a query string", () => {
    const event = createEvent({
      url: "https://on/promo/anything",
    });

    const result = handleRedirects(event, [
      {
        source: "/promo/:path*",
        destination: "/?ref=promo",
        locale: false,
        statusCode: 308,
        regex: "^(?!/_next)/promo(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
      },
    ]);

    expect(result.statusCode).toEqual(308);
    expect(result.headers.Location).toEqual("https://on/?ref=promo");
  });
});

describe("case-insensitive route matching", () => {
  afterEach(() => {
    RoutesManifest.caseSensitive = false;
  });

  const redirects = [
    {
      source: "/mypartner",
      destination: "/learn/partners/mypartner",
      regex: "^/mypartner(?:/)?$",
      statusCode: 308,
    },
  ];

  it("should match redirects regardless of casing by default", () => {
    const event = createEvent({ url: "https://on/MyPartner" });

    const result = handleRedirects(event, redirects);

    expect(result.statusCode).toEqual(308);
    expect(result.headers.Location).toEqual(
      "https://on/learn/partners/mypartner",
    );
  });

  it("should not match redirects with different casing when case sensitive", () => {
    RoutesManifest.caseSensitive = true;
    const event = createEvent({ url: "https://on/MyPartner" });

    const result = handleRedirects(event, redirects);

    expect(result).toBeUndefined();
  });

  // Rewrites run after the middleware, which is matched case-sensitively.
  it("should match rewrites case-sensitively", () => {
    const event = createEvent({ url: "https://on/MyPartner" });

    const result = handleRewrites(event, [
      {
        source: "/mypartner",
        destination: "/learn/partners/mypartner",
        regex: "^/mypartner(?:/)?$",
      },
    ]);

    expect(result.internalEvent.rawPath).toEqual("/MyPartner");
  });

  it("should match config headers regardless of casing by default", () => {
    const event = createEvent({ url: "https://on/MyPartner" });

    const result = getNextConfigHeaders(event, [
      {
        source: "/mypartner",
        regex: "^/mypartner(?:/)?$",
        headers: [{ key: "foo", value: "bar" }],
      },
    ]);

    expect(result).toEqual({ foo: "bar" });
  });
});

describe("handleRewrites", () => {
  it("should not rewrite with empty rewrites", () => {
    const event = createEvent({
      url: "https://on/foo?hello=world",
    });

    const result = handleRewrites(event, []);

    expect(result).toEqual({
      internalEvent: event,
      isExternalRewrite: false,
    });
  });

  it("should rewrite with params", () => {
    const event = createEvent({
      url: "https://on/albums/foo/bar",
    });

    const rewrites = [
      {
        source: "/albums/:album",
        destination: "/rewrite/albums/:album",
        regex: "^/albums(?:/([^/]+?))(?:/)?$",
      },
      {
        source: "/albums/:album/:song",
        destination: "/rewrite/albums/:album/:song",
        regex: "^/albums(?:/([^/]+?))(?:/([^/]+?))(?:/)?$",
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        rawPath: "/rewrite/albums/foo/bar",
        url: "https://on/rewrite/albums/foo/bar",
      },
      __rewrite: rewrites[1],
      isExternalRewrite: false,
    });
  });

  // Next.js disables path-to-regexp value validation when compiling a matched
  // destination. https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L254-L264
  it.each([
    { path: "/capture/", destination: "https://on/target/" },
    { path: "/capture/a/b", destination: "https://on/target/a/b" },
  ])("should compile the captured path in $path", ({ path, destination }) => {
    const event = createEvent({
      url: `https://on${path}`,
    });
    const rewrites = [
      {
        source: "/capture/:value(.*)",
        destination: "/target/:value",
        regex: "^/capture(?:/(.*))(?:/)?$",
      },
    ];

    const result = handleRewrites(event, rewrites);

    expect(result.internalEvent.url).toBe(destination);
  });

  // Next.js compiles non-path values without validating them against a path
  // segment pattern. https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L127-L160
  it("should compile a slash-containing condition capture in the query", () => {
    const event = createEvent({
      url: "https://on/capture-query?value=a/b",
    });
    const rewrites = [
      {
        source: "/capture-query",
        destination: "/target?next=:value",
        regex: "^/capture-query(?:/)?$",
        has: [
          {
            type: "query" as const,
            key: "value",
            value: "(?<value>.*)",
          },
        ],
      },
    ];

    const result = handleRewrites(event, rewrites);

    expect(result.internalEvent).toEqual({
      ...event,
      query: { value: "a/b", next: "a/b" },
      rawPath: "/target",
      url: "https://on/target?value=a%2Fb&next=a%2Fb",
    });
  });

  // Adapted from Next.js's duplicate-query redirect regression.
  // https://github.com/vercel/next.js/blob/ae745ba/test/e2e/custom-routes/custom-routes.test.ts#L1314-L1331
  it.each([
    {
      search: "value=first&value=last",
      rewrittenSearch: "value=first&value=last",
      selected: "last",
    },
    {
      search: "value=first&value=",
      rewrittenSearch: "value=first&value=",
      selected: "",
    },
    {
      search: "value=first&value",
      rewrittenSearch: "value=first&value=",
      selected: "",
    },
  ])(
    "should capture the final repeated query value from $search",
    ({ search, rewrittenSearch, selected }) => {
      const event = createEvent({
        url: `https://on/repeated-query?${search}`,
      });
      const rewrites = [
        {
          source: "/repeated-query",
          destination: "/target?selected=:selected",
          regex: "^/repeated-query(?:/)?$",
          has: [
            {
              type: "query" as const,
              key: "value",
              value: "(?<selected>.*)",
            },
          ],
        },
      ];

      const result = handleRewrites(event, rewrites);

      expect(result.internalEvent).toEqual({
        ...event,
        query: { value: ["first", selected], selected },
        rawPath: "/target",
        url: `https://on/target?${rewrittenSearch}&selected=${selected}`,
      });
      expect(result.__rewrite).toBe(rewrites[0]);
    },
  );

  it("should still reject a missing required destination parameter", () => {
    const event = createEvent({
      url: "https://on/capture",
    });

    expect(() =>
      handleRewrites(event, [
        {
          source: "/capture",
          destination: "/target/:missing",
          regex: "^/capture(?:/)?$",
        },
      ]),
    ).toThrow('Expected "missing" to be a string');
  });

  // Next.js encodes hostname parameters when compiling external destinations.
  // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L265-L270
  it("should not let a captured slash reshape the destination authority", () => {
    const event = createEvent({
      url: "https://on/capture-host?tenant=evil.com/",
    });

    expect(() =>
      handleRewrites(event, [
        {
          source: "/capture-host",
          destination: "https://:tenant.internal/target",
          regex: "^/capture-host(?:/)?$",
          has: [
            {
              type: "query",
              key: "tenant",
              value: "(?<tenant>.*)",
            },
          ],
        },
      ]),
    ).toThrow("Invalid URL");
  });

  // Adapted from Next.js's host capture redirect regression.
  // https://github.com/vercel/next.js/blob/ae745ba/test/e2e/custom-routes/custom-routes.test.ts#L1292-L1312
  it("should capture from a normalized hostname", () => {
    const event = createEvent({
      url: "https://on/capture-host",
      headers: { host: "HELLO-test.EXAMPLE.com:3000" },
    });
    const rewrites = [
      {
        source: "/capture-host",
        destination: "https://:subdomain.example.com/target",
        regex: "^/capture-host(?:/)?$",
        has: [
          {
            type: "host" as const,
            value: "(?<subdomain>.*)-test\\.example\\.com",
          },
        ],
      },
    ];

    const result = handleRewrites(event, rewrites);

    expect(result.internalEvent).toEqual({
      ...event,
      rawPath: "/target",
      url: "https://hello.example.com/target",
    });
    expect(result.__rewrite).toBe(rewrites[0]);
    expect(result.isExternalRewrite).toBe(true);
  });

  // Next.js exposes the full match as `host` when a host pattern has no named
  // groups. https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L101-L110
  it("should expose the normalized hostname as an implicit host capture", () => {
    const event = createEvent({
      url: "https://on/capture-host",
      headers: { host: "EXAMPLE.com:3000" },
    });
    const rewrites = [
      {
        source: "/capture-host",
        destination: "/target?matched=:host",
        regex: "^/capture-host(?:/)?$",
        has: [{ type: "host" as const, value: "example\\.com" }],
      },
    ];

    const result = handleRewrites(event, rewrites);

    expect(result.internalEvent).toEqual({
      ...event,
      query: { host: "example.com", matched: "example.com" },
      rawPath: "/target",
      url: "https://on/target?host=example.com&matched=example.com",
    });
    expect(result.__rewrite).toBe(rewrites[0]);
  });

  // Adapted from Next.js's value-less condition parameter regressions.
  // https://github.com/vercel/next.js/blob/ae745ba/test/e2e/custom-routes/custom-routes.test.ts#L1083-L1151
  it.each([
    {
      name: "header",
      event: { headers: { "x-tenant-123-id": "alpha" } },
      has: { type: "header", key: "X-Tenant-123-ID" },
      destination: "/target/:xtenantid",
      path: "/target/alpha",
      url: "https://on/target/alpha",
    },
    {
      name: "cookie",
      event: { cookies: { "session-id": "beta" } },
      has: { type: "cookie", key: "session-id" },
      destination: "/target/:sessionid",
      path: "/target/beta",
      url: "https://on/target/beta",
    },
    {
      name: "query",
      event: { url: "https://on/value-less?my-query=gamma" },
      has: { type: "query", key: "my-query" },
      destination: "/target/:myquery",
      path: "/target/gamma",
      url: "https://on/target/gamma?my-query=gamma",
    },
    {
      name: "repeated query",
      event: { url: "https://on/value-less?items=one&items=two" },
      has: { type: "query", key: "items" },
      destination: "/target/:items*",
      path: "/target/one/two",
      url: "https://on/target/one/two?items=one&items=two",
    },
  ] satisfies {
    name: string;
    event: PartialEvent;
    has: RouteHas;
    destination: string;
    path: string;
    url: string;
  }[])(
    "should expose a value-less $name condition",
    ({ event: partialEvent, has, destination, path, url }) => {
      const event = createEvent({
        url: "https://on/value-less",
        ...partialEvent,
      });
      const rewrites = [
        {
          source: "/value-less",
          destination,
          regex: "^/value-less(?:/)?$",
          has: [has],
        },
      ];

      const result = handleRewrites(event, rewrites);

      expect(result.internalEvent).toEqual({
        ...event,
        rawPath: path,
        url,
      });
      expect(result.__rewrite).toBe(rewrites[0]);
    },
  );

  // Next.js compiles destination query values as non-path strings while
  // preserving repeat separators.
  // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L292-L302
  it("should separate repeated value-less parameters in a destination query", () => {
    const event = createEvent({
      url: "https://on/value-less?items=one&items=two",
    });
    const rewrites = [
      {
        source: "/value-less",
        destination: "/target?selected=:items*",
        regex: "^/value-less(?:/)?$",
        has: [{ type: "query" as const, key: "items" }],
      },
    ];

    const result = handleRewrites(event, rewrites);

    expect(result.internalEvent).toEqual({
      ...event,
      query: { items: ["one", "two"], selected: "one/two" },
      rawPath: "/target",
      url: "https://on/target?items=one&items=two&selected=one%2Ftwo",
    });
    expect(result.__rewrite).toBe(rewrites[0]);
  });

  it("should not expose a patterned condition without a capture group", () => {
    const event = createEvent({
      url: "https://on/value-less",
      headers: { "x-tenant-id": "alpha" },
    });

    expect(() =>
      handleRewrites(event, [
        {
          source: "/value-less",
          destination: "/target/:xtenantid",
          regex: "^/value-less(?:/)?$",
          has: [{ type: "header", key: "x-tenant-id", value: "alpha" }],
        },
      ]),
    ).toThrow('Expected "xtenantid" to be a string');
  });

  // Next.js uses successful `has` predicates to build parameters, while
  // nonmatching `missing` predicates contribute nothing.
  // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L92-L125
  it.each([
    { type: "header", key: "x-blocked", value: "(?<value>.*)" },
    { type: "cookie", key: "blocked", value: "(?<value>.*)" },
    { type: "query", key: "blocked", value: "(?<value>.*)" },
    { type: "host", value: "(?<value>.*)" },
  ] satisfies RouteHas[])(
    "should not let an absent $type condition overwrite a source parameter",
    (missing) => {
      const event = createEvent({ url: "https://on/source/from-source" });
      const rewrites = [
        {
          source: "/source/:value",
          destination: "/target/:value",
          regex: "^/source(?:/([^/]+?))(?:/)?$",
          missing: [missing],
        },
      ];

      const result = handleRewrites(event, rewrites);

      expect(result.internalEvent).toEqual({
        ...event,
        rawPath: "/target/from-source",
        url: "https://on/target/from-source",
      });
      expect(result.__rewrite).toBe(rewrites[0]);
    },
  );

  it("should not let a missing condition overwrite a has parameter", () => {
    const event = createEvent({
      url: "https://on/combined?tenant=alpha",
    });
    const rewrites = [
      {
        source: "/combined",
        destination: "/target/:value",
        regex: "^/combined(?:/)?$",
        has: [{ type: "query" as const, key: "tenant", value: "(?<value>.*)" }],
        missing: [
          { type: "query" as const, key: "blocked", value: "(?<value>.*)" },
        ],
      },
    ];

    const result = handleRewrites(event, rewrites);

    expect(result.internalEvent).toEqual({
      ...event,
      rawPath: "/target/alpha",
      url: "https://on/target/alpha?tenant=alpha",
    });
    expect(result.__rewrite).toBe(rewrites[0]);
  });

  it("should reject a rewrite when a missing condition matches", () => {
    const event = createEvent({ url: "https://on/blocked?blocked=true" });

    const result = handleRewrites(event, [
      {
        source: "/blocked",
        destination: "/unexpected",
        regex: "^/blocked(?:/)?$",
        missing: [{ type: "query", key: "blocked", value: "true" }],
      },
    ]);

    expect(result.internalEvent).toEqual(event);
    expect(result.__rewrite).toBeUndefined();
  });

  // Related upstream catch-all fixture and tests:
  // https://github.com/vercel/next.js/blob/ae745ba/test/e2e/custom-routes-catchall/next.config.js
  // https://github.com/vercel/next.js/blob/ae745ba/test/e2e/custom-routes-catchall/custom-routes-catchall.test.ts
  it("should rewrite an empty optional catch-all to the internal root", () => {
    const event = createEvent({
      url: "https://on/legacy",
    });
    const rewrites = [
      {
        source: "/legacy/:path*",
        destination: "/:path*",
        regex: "^/legacy(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
      },
    ];

    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        rawPath: "/",
        url: "https://on/",
      },
      __rewrite: rewrites[0],
      isExternalRewrite: false,
    });
  });

  it("should rewrite without params", () => {
    const event = createEvent({
      url: "https://on/foo",
    });

    const rewrites = [
      {
        source: "foo",
        destination: "/bar",
        regex: "^/foo(?:/)?$",
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        rawPath: "/bar",
        url: "https://on/bar",
      },
      __rewrite: rewrites[0],
      isExternalRewrite: false,
    });
  });

  it("should keep encoded characters in query values when rewriting", () => {
    const event = createEvent({
      url: "https://on/foo/details?brand=h%26m",
    });

    const rewrites = [
      {
        source: "/foo/:section",
        destination: "/bar?q=a%3Db#:section",
        regex: "^/foo(?:/([^/]+?))(?:/)?$",
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result.internalEvent.query).toEqual({ brand: "h&m", q: "a=b" });
    expect(result.internalEvent.url).toBe(
      "https://on/bar?brand=h%26m&q=a%3Db#details",
    );
  });

  it("should rewrite externally", () => {
    const event = createEvent({
      url: "https://on/albums/foo/bar",
    });

    const rewrites = [
      {
        source: "/albums/:album/:song",
        destination: "https://external.com/search?album=:album&song=:song",
        regex: "^/albums(?:/([^/]+?))(?:/([^/]+?))(?:/)?$",
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        query: {
          album: "foo",
          song: "bar",
        },
        rawPath: "/search",
        url: "https://external.com/search?album=foo&song=bar",
      },
      __rewrite: rewrites[0],
      isExternalRewrite: true,
    });
  });

  it("should rewrite externally with a literal port", () => {
    const event = createEvent({
      url: "https://on/api/applications",
      method: "POST",
      headers: { authorization: "Bearer token" },
      body: '{"name":"OpenNext"}',
    });

    const rewrites = [
      {
        source: "/api/:path*",
        destination: "http://127.0.0.1:48952/api/:path*",
        regex: "^/api(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        rawPath: "/api/applications",
        url: "http://127.0.0.1:48952/api/applications",
      },
      __rewrite: rewrites[0],
      isExternalRewrite: true,
    });
  });

  // For reference https://github.com/opennextjs/opennextjs-aws/issues/1217
  it("should rewrite to the root with a query string", () => {
    const event = createEvent({
      url: "https://on/promo/anything",
    });

    const rewrites = [
      {
        source: "/promo/:path*",
        destination: "/?ref=promo",
        regex: "^/promo(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        query: { path: ["anything"], ref: "promo" },
        rawPath: "/",
        url: "https://on/?path=anything&ref=promo",
      },
      __rewrite: rewrites[0],
      isExternalRewrite: false,
    });
  });

  // For reference https://github.com/opennextjs/opennextjs-aws/issues/1217
  it("should rewrite externally to a query string without a path", () => {
    const event = createEvent({
      url: "https://on/albums/foo",
    });

    const rewrites = [
      {
        source: "/albums/:album",
        destination: "https://external.com?album=:album",
        regex: "^/albums(?:/([^/]+?))(?:/)?$",
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        query: { album: "foo" },
        rawPath: "/",
        url: "https://external.com?album=foo",
      },
      __rewrite: rewrites[0],
      isExternalRewrite: true,
    });
  });

  it("should rewrite with matching path with has condition", () => {
    const event = createEvent({
      url: "https://on/albums/foo?has=true",
    });

    const rewrites = [
      {
        source: "/albums/:album",
        destination: "/rewrite/albums/:album",
        regex: "^/albums(?:/([^/]+?))(?:/)?$",
        has: [
          {
            type: "query",
            key: "has",
            value: "true",
          },
        ],
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        rawPath: "/rewrite/albums/foo",
        url: "https://on/rewrite/albums/foo?has=true",
      },
      __rewrite: rewrites[0],
      isExternalRewrite: false,
    });
  });

  it("should rewrite with matching path with missing condition", () => {
    const event = createEvent({
      url: "https://on/albums/foo",
      headers: {
        has: "true",
      },
    });

    const rewrites = [
      {
        source: "/albums/:album",
        destination: "/rewrite/albums/:album",
        regex: "^/albums(?:/([^/]+?))(?:/)?$",
        missing: [
          {
            type: "header",
            key: "missing",
          },
        ],
      },
    ];
    const result = handleRewrites(event, rewrites);

    expect(result).toEqual({
      internalEvent: {
        ...event,
        rawPath: "/rewrite/albums/foo",
        url: "https://on/rewrite/albums/foo",
      },
      __rewrite: rewrites[0],
      isExternalRewrite: false,
    });
  });
});

describe("handleAllRewrites", () => {
  const userRewrite = {
    source: "/@:org/:space/:path*",
    destination: "/orgs/:org/s/:space/:path*",
    regex: "^/@([^/]+?)/([^/]+?)(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
  };
  const interceptionRewrite = {
    source: "/orgs/:org/s/:space/delete",
    destination: "/(...)orgs/:org/s/:space/delete",
    regex: "^/orgs/([^/]+?)/s/([^/]+?)/delete(?:/)?$",
    has: [{ type: "header", key: "next-url" } satisfies RouteHas],
  };

  it("should not rewrite with empty rewrites", async () => {
    const event = createEvent({ url: "https://on/foo?hello=world" });

    const result = await handleAllRewrites(event, []);

    expect(result).toEqual({
      internalEvent: event,
      isExternalRewrite: false,
    });
  });

  // See https://github.com/opennextjs/opennextjs-aws/issues/1215
  it("should apply a later rewrite to the result of an earlier one", async () => {
    const event = createEvent({
      url: "https://on/@acme/demo/delete",
      headers: { "next-url": "/orgs/acme" },
    });

    const result = await handleAllRewrites(event, [
      userRewrite,
      interceptionRewrite,
    ]);

    expect(result.internalEvent.rawPath).toBe("/(...)orgs/acme/s/demo/delete");
    expect(result.__rewrite).toBe(interceptionRewrite);
    expect(result.isExternalRewrite).toBe(false);
  });

  it("should keep the earlier rewrite when a later one does not match", async () => {
    const event = createEvent({ url: "https://on/@acme/demo/delete" });

    const result = await handleAllRewrites(event, [
      userRewrite,
      interceptionRewrite,
    ]);

    expect(result.internalEvent.rawPath).toBe("/orgs/acme/s/demo/delete");
    expect(result.__rewrite).toBe(userRewrite);
  });

  // Next.js adds unused parameters to the query and evaluates later rewrites
  // against that updated query. See:
  // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L286-L302
  // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/server/lib/router-utils/resolve-routes.ts#L863-L932
  it("should expose unused source parameters to later rewrites", async () => {
    const event = createEvent({ url: "https://on/from/42" });
    const firstRewrite = {
      source: "/from/:id",
      destination: "/middle",
      regex: "^/from/([^/]+?)(?:/)?$",
    };
    const secondRewrite = {
      source: "/middle",
      destination: "/target/:id",
      regex: "^/middle(?:/)?$",
      has: [
        { type: "query", key: "id", value: "(?<id>\\d+)" } satisfies RouteHas,
      ],
    };

    const result = await handleAllRewrites(event, [
      firstRewrite,
      secondRewrite,
    ]);

    expect(result.internalEvent.rawPath).toBe("/target/42");
    expect(result.internalEvent.query).toEqual({ id: "42" });
    expect(result.__rewrite).toBe(secondRewrite);
  });

  it("should stop when the caller asks to after a match", async () => {
    const event = createEvent({ url: "https://on/from/42" });
    const firstRewrite = {
      source: "/from/:id",
      destination: "/middle",
      regex: "^/from/([^/]+?)(?:/)?$",
    };
    const secondRewrite = {
      source: "/middle",
      destination: "/target",
      regex: "^/middle(?:/)?$",
    };
    const shouldStop = vi.fn((rewritten: InternalEvent) => {
      return rewritten.rawPath === "/middle";
    });

    const result = await handleAllRewrites(
      event,
      [firstRewrite, secondRewrite],
      shouldStop,
    );

    expect(shouldStop).toHaveBeenCalledTimes(1);
    expect(result.internalEvent.rawPath).toBe("/middle");
    expect(result.__rewrite).toBe(firstRewrite);
  });

  it("should stop at an external rewrite", async () => {
    const event = createEvent({ url: "https://on/external/page" });
    const externalRewrite = {
      source: "/external/:path*",
      destination: "https://example.com/proxied/:path*",
      regex: "^/external(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
    };
    const afterExternalRewrite = {
      source: "/proxied/:path*",
      destination: "/internal/:path*",
      regex: "^/proxied(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$",
    };

    const result = await handleAllRewrites(event, [
      externalRewrite,
      afterExternalRewrite,
    ]);

    expect(result.internalEvent.url).toBe("https://example.com/proxied/page");
    expect(result.__rewrite).toBe(externalRewrite);
    expect(result.isExternalRewrite).toBe(true);
  });
});

describe("fixDataPage", () => {
  it("should return 404 for data requests that don't match the buildId", () => {
    const event = createEvent({
      url: "https://on/_next/data/xyz/test",
    });

    const response = fixDataPage(event, "abc");

    expect(response.statusCode).toEqual(404);
  });

  it("should not return 404 for data requests that don't match the buildId", () => {
    const event = createEvent({
      url: "https://on/_next/data/abc/test",
    });

    const response = fixDataPage(event, "abc");

    expect(response.statusCode).not.toEqual(404);
    expect(response).toEqual(event);
  });

  it("should not return 404 for data requests (with base path) that don't match the buildId", () => {
    NextConfig.basePath = "/base";

    const event = createEvent({
      url: "https://on/base/_next/data/abc/test",
    });

    const response = fixDataPage(event, "abc");

    expect(response.statusCode).not.toEqual(404);
    expect(response).toEqual(event);
  });

  it("should remove json extension from data requests and add __nextDataReq to query", () => {
    const event = createEvent({
      url: "https://on/_next/data/abc/test/file.json?hello=world",
    });

    const response = fixDataPage(event, "abc");

    expect(response).toEqual({
      ...event,
      rawPath: "/test/file",
      url: "https://on/test/file?hello=world&__nextDataReq=1",
      headers: { "x-nextjs-data": "1" },
    });
  });

  it("should remove json extension from data requests (with base path) and add __nextDataReq to query", () => {
    const mockBasePath = "/base";
    NextConfig.basePath = mockBasePath;

    const event = createEvent({
      url: `https://on${mockBasePath}/_next/data/abc/test/file.json?hello=world`,
    });

    const response = fixDataPage(event, "abc");

    expect(response).toEqual({
      ...event,
      rawPath: `${mockBasePath}/test/file`,
      url: `https://on${mockBasePath}/test/file?hello=world&__nextDataReq=1`,
      headers: { "x-nextjs-data": "1" },
    });
  });

  it.each([
    "/_next/data/abchttp:x/api/protected.json",
    "/_next/data/abchttps:/api/protected.json",
    "/_next/data/abchttp:evil.example/x/.json",
    "/_next/data/abcdef/test.json",
    "/_next/data/abc.json",
  ])(
    "should return 404 when the buildId is not followed by a separator (%s)",
    (path) => {
      const event = createEvent({ url: `https://on${path}` });

      const response = fixDataPage(event, "abc");

      expect(response.statusCode).toEqual(404);
    },
  );

  it.each([
    "/base/_next/data/abchttp:x/api/protected.json",
    "/base/_next/data/xyz/test.json",
    "/base/_next/data/",
    "/base/_next/data/abc",
  ])(
    "should return 404 for paths under the base path data prefix that are not data requests for this build (%s)",
    (path) => {
      NextConfig.basePath = "/base";
      const event = createEvent({ url: `https://on${path}` });

      const response = fixDataPage(event, "abc");

      expect(response.statusCode).toEqual(404);
    },
  );

  it("should return 404 for data requests outside of the base path", () => {
    NextConfig.basePath = "/base";
    const event = createEvent({
      url: "https://on/_next/data/abc/test.json",
    });

    const response = fixDataPage(event, "abc");

    expect(response.statusCode).toEqual(404);
  });

  it.each([
    ["/_next/data/abc/_next/data/abc/admin.json.json", undefined, undefined],
    ["/_next/data/abc/_next/data/abc/admin.json.json", undefined, true],
    ["/_next/data/abc/_NEXT/data/abc/admin.json.json", undefined, true],
    ["/_next/data/abc/_next/static/x.json", undefined, undefined],
    ["/_next/data/abc/_next/data/abc/admin", undefined, true],
    ["/base/_next/data/abc/_next/data/abc/admin.json.json", "/base", true],
  ])(
    "should return 404 for a page path under /_next/ (%s, basePath: %s, trailingSlash: %s)",
    (path, basePath, trailingSlash) => {
      NextConfig.basePath = basePath;
      NextConfig.trailingSlash = trailingSlash;
      const event = createEvent({ url: `https://on${path}` });

      const response = fixDataPage(event, "abc");

      expect(response.statusCode).toEqual(404);
    },
  );

  describe("with i18n", () => {
    beforeEach(() => {
      NextConfig.i18n = { locales: ["en", "nl"], defaultLocale: "en" };
    });

    afterEach(() => {
      NextConfig.i18n = undefined;
    });

    it.each([
      "/_next/data/abc/en/_next/data/abc/en/admin.json.json",
      "/_next/data/abc/nl/_next/data/abc/nl/admin.json/.json",
      "/_next/data/abc/EN/_next/data/abc/en/admin.json.json",
      "/_next/data/abc/en/_NEXT/static/x.json",
    ])(
      "should return 404 for a page path under /<locale>/_next/ (%s)",
      (path) => {
        const event = createEvent({ url: `https://on${path}` });

        const response = fixDataPage(event, "abc");

        expect(response.statusCode).toEqual(404);
      },
    );

    it.each([
      ["/_next/data/abc/en.json", "/en"],
      ["/_next/data/abc/en/admin.json", "/en/admin"],
      ["/_next/data/abc/en/_nextjs/admin.json", "/en/_nextjs/admin"],
      ["/_next/data/abc/fr/_next/admin.json", "/fr/_next/admin"],
    ])("should serve the data request %s", (path, pagePath) => {
      const event = createEvent({ url: `https://on${path}` });

      const response = fixDataPage(event, "abc") as InternalEvent;

      expect(response.rawPath).toBe(pagePath);
    });
  });

  it("should not allow the data path to change the origin", () => {
    const event = createEvent({
      url: "https://on/_next/data/abc//evil.example/x.json",
    });

    const response = fixDataPage(event, "abc") as InternalEvent;

    expect(response.rawPath).toBe("//evil.example/x");
    expect(response.url).toBe("https://on//evil.example/x?__nextDataReq=1");
  });

  it("should override a client supplied __nextDataReq", () => {
    const event = createEvent({
      url: "https://on/_next/data/abc/test.json?__nextDataReq=0",
    });

    const response = fixDataPage(event, "abc") as InternalEvent;

    expect(response.query.__nextDataReq).toBe("1");
    expect(response.url).toBe("https://on/test?__nextDataReq=1");
  });

  it("should rewrite /index to /", () => {
    const event = createEvent({
      url: "https://on/_next/data/abc/index.json",
    });

    const response = fixDataPage(event, "abc") as InternalEvent;

    expect(response.rawPath).toBe("/");
    expect(response.url).toBe("https://on/?__nextDataReq=1");
  });

  it("should rewrite /index to the base path", () => {
    NextConfig.basePath = "/base";
    const event = createEvent({
      url: "https://on/base/_next/data/abc/index.json",
    });

    const response = fixDataPage(event, "abc") as InternalEvent;

    expect(response.rawPath).toBe("/base");
    expect(response.url).toBe("https://on/base?__nextDataReq=1");
  });

  describe("with trailingSlash", () => {
    beforeEach(() => {
      NextConfig.trailingSlash = true;
    });

    it.each([
      ["/_next/data/abc/vault.json", undefined, "/vault/"],
      ["/_next/data/abc/page/.json", undefined, "/page/"],
      ["/_next/data/abc/index.json", undefined, "/"],
      ["/base/_next/data/abc/vault.json", "/base", "/base/vault/"],
      ["/base/_next/data/abc/index.json", "/base", "/base/"],
      ["/_next/data/abc/docs/v1.2/.json", undefined, "/docs/v1.2/"],
    ])(
      "should add a trailing slash to %s like Next.js",
      (path, basePath, pagePath) => {
        NextConfig.basePath = basePath;
        const event = createEvent({ url: `https://on${path}?a=1` });

        const response = fixDataPage(event, "abc") as InternalEvent;

        expect(response.rawPath).toBe(pagePath);
        expect(response.url).toBe(`https://on${pagePath}?a=1&__nextDataReq=1`);
        expect(response.headers["x-nextjs-data"]).toBe("1");
      },
    );

    it.each([
      ["/_next/data/abc/docs/v1.2.json", undefined, "/docs/v1.2"],
      ["/base/_next/data/abc/docs/v1.2.json", "/base", "/base/docs/v1.2"],
    ])(
      "should not add a trailing slash to %s when the last segment looks like a file, as for the page",
      (path, basePath, pagePath) => {
        NextConfig.basePath = basePath;
        NextConfig.skipTrailingSlashRedirect = false;
        const event = createEvent({ url: `https://on${path}` });

        const response = fixDataPage(event, "abc") as InternalEvent;

        expect(response.rawPath).toBe(pagePath);
        // The page is not redirected either
        expect(
          handleRedirects(createEvent({ url: `https://on${pagePath}` }), []),
        ).toBeUndefined();
        expect(handleRedirects(response, [])).toBeUndefined();
      },
    );
  });
});

describe("handleFallbackFalse", () => {
  // Next.js (15 and 16) keys the prerender manifest with decoded paths,
  // keeping the path delimiters encoded (i.e. the slug `a/b` is keyed `a%2Fb`).
  const prerenderManifest = {
    routes: {
      "/learn/Finance/bitcoin": { initialRevalidateSeconds: false },
      "/learn/Finance 101/bitcoin": { initialRevalidateSeconds: false },
      "/learn/Présentation": { initialRevalidateSeconds: false },
      "/learn/a%2Fb": { initialRevalidateSeconds: false },
    },
    dynamicRoutes: {
      "/learn/[...slug]": {
        routeRegex: "^/learn/(.+?)(?:/)?$",
        fallback: false,
        dataRouteRegex: "^/_next/data/BUILD_ID/learn/(.+?)\\.json$",
      },
    },
    preview: { previewModeId: "id" },
  } satisfies PrerenderManifest;

  afterEach(() => {
    NextConfig.i18n = undefined;
    NextConfig.trailingSlash = undefined;
  });

  it.each([
    ["a path that needs no decoding", "/learn/Finance/bitcoin"],
    ["an encoded space", "/learn/Finance%20101/bitcoin"],
    ["an encoded non-ASCII character", "/learn/Pr%C3%A9sentation"],
    ["an encoded ASCII character", "/learn/Fin%61nce/bitcoin"],
    ["an encoded slash", "/learn/a%2Fb"],
    ["a lowercase encoded slash", "/learn/a%2fb"],
    ["fully encoded characters", "/learn/%61%2F%62"],
  ])("should serve a prerendered route with %s", (_, path) => {
    const event = createEvent({ url: `https://on${path}` });

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event.rawPath).toBe(path);
    expect(response.isISR).toBe(true);
  });

  it.each([
    ["a route that is not prerendered", "/learn/Missing%20101/page"],
    [
      "an encoded slash that does not split segments",
      "/learn/Finance%2Fbitcoin",
    ],
    ["a decoded slash that is keyed encoded", "/learn/a/b"],
    ["a double encoded path", "/learn/Finance%2520101/bitcoin"],
    ["a non-normalized unicode path", "/learn/Pre%CC%81sentation"],
    ["a malformed escape sequence", "/learn/%E0%A4%A"],
  ])("should 404 %s", (_, path) => {
    const event = createEvent({ url: `https://on${path}` });

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event.rawPath).toBe("/404");
    expect(response.event.url).toBe("https://on/404");
    expect(response.event.headers["x-invoke-status"]).toBe("404");
    expect(response.isISR).toBe(false);
  });

  describe("forwarded Server Actions", () => {
    // `/catchAll/[...slug]` and `/page/[...all]` are App Router pages, `/page/[slug]` a Pages
    // Router page that takes precedence over `/page/[...all]`
    const fallbackFalseManifest = {
      routes: {},
      dynamicRoutes: {
        "/catchAll/[...slug]": {
          routeRegex: "^/catchAll/(.+?)(?:/)?$",
          fallback: false,
          dataRouteRegex: "^/catchAll/(.+?)\\.rsc$",
        },
        "/optional/[[...slug]]": {
          routeRegex: "^/optional(?:/(.+?))?(?:/)?$",
          fallback: false,
          dataRouteRegex: "^/optional(?:/(.+?))?\\.rsc$",
        },
        "/page/[slug]": {
          routeRegex: "^/page/([^/]+?)(?:/)?$",
          fallback: false,
          dataRouteRegex: "^/_next/data/BUILD_ID/page/([^/]+?)\\.json$",
        },
        "/page/[...all]": {
          routeRegex: "^/page/(.+?)(?:/)?$",
          fallback: false,
          dataRouteRegex: "^/page/(.+?)\\.rsc$",
        },
      },
      preview: { previewModeId: "id" },
    } satisfies PrerenderManifest;
    const forwardedAction = {
      "next-action": "abc",
      "x-action-forwarded": "1",
    };

    it.each([
      ["a path", "https://on/catchAll/_forwarded-action"],
      [
        "a catch-all path",
        "https://on/catchAll/_forwarded-action/_forwarded-action",
      ],
      ["an optional catch-all path", "https://on/optional/_forwarded-action"],
    ])("should not 404 a Server Action forwarded to %s", (_, url) => {
      const event = createEvent({
        url,
        method: "POST",
        headers: forwardedAction,
      });

      const response = handleFallbackFalse(event, fallbackFalseManifest);

      expect(response.event).toBe(event);
      expect(response.isISR).toBe(false);
    });

    it("should not 404 a forwarded Server Action with trailingSlash", () => {
      NextConfig.trailingSlash = true;
      const event = createEvent({
        url: "https://on/catchAll/_forwarded-action/",
        method: "POST",
        headers: forwardedAction,
      });

      const response = handleFallbackFalse(event, fallbackFalseManifest);

      expect(response.event).toBe(event);
      expect(response.isISR).toBe(false);
    });

    it.each([
      [
        "a Server Action without x-action-forwarded",
        "/catchAll/_forwarded-action",
        "POST",
        { "next-action": "abc" },
      ],
      [
        "a Server Action with an empty x-action-forwarded header",
        "/catchAll/_forwarded-action",
        "POST",
        { "next-action": "abc", "x-action-forwarded": "" },
      ],
      [
        "a Server Action with a param value",
        "/catchAll/missing",
        "POST",
        forwardedAction,
      ],
      [
        "a Server Action with a param value after the placeholder",
        "/catchAll/_forwarded-action/missing",
        "POST",
        forwardedAction,
      ],
      [
        "a Server Action to an empty optional catch-all",
        "/optional",
        "POST",
        forwardedAction,
      ],
      [
        "a form",
        "/catchAll/_forwarded-action",
        "POST",
        { "content-type": "application/x-www-form-urlencoded" },
      ],
      [
        "a multipart form",
        "/catchAll/_forwarded-action",
        "POST",
        { "content-type": "multipart/form-data; boundary=----x" },
      ],
      [
        "a GET with a Server Action id",
        "/catchAll/_forwarded-action",
        "GET",
        forwardedAction,
      ],
      [
        "a Server Action to a Pages Router page before an App Router catch-all",
        "/page/_forwarded-action",
        "POST",
        forwardedAction,
      ],
    ])("should 404 %s", (_, path, method, headers) => {
      const event = createEvent({ url: `https://on${path}`, method, headers });

      const response = handleFallbackFalse(event, fallbackFalseManifest);

      expect(response.event.rawPath).toBe("/404");
    });
  });

  it("should serve an encoded prerendered route with a trailing slash", () => {
    NextConfig.trailingSlash = true;
    const event = createEvent({
      url: "https://on/learn/Finance%20101/bitcoin/",
    });

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event.rawPath).toBe("/learn/Finance%20101/bitcoin/");
    expect(response.isISR).toBe(true);
  });

  it("should serve a prerendered route with a trailing slash even when trailingSlash is false", () => {
    NextConfig.trailingSlash = false;
    const event = createEvent({
      url: "https://on/learn/Finance%20101/bitcoin/",
    });

    const response = handleFallbackFalse(event, prerenderManifest);

    expect(response.event).toBe(event);
    expect(response.isISR).toBe(true);
  });

  it("should serve an encoded prerendered route for the default locale", () => {
    NextConfig.i18n = { locales: ["en", "nl"], defaultLocale: "en" };
    const event = createEvent({
      url: "https://on/learn/Finance%20101/bitcoin",
    });

    const response = handleFallbackFalse(event, {
      ...prerenderManifest,
      routes: {
        "/en/learn/Finance 101/bitcoin": { initialRevalidateSeconds: false },
      },
    });

    expect(response.event.rawPath).toBe("/learn/Finance%20101/bitcoin");
    expect(response.isISR).toBe(true);
  });
});
