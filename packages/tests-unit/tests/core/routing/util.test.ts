/* eslint-disable sonarjs/no-duplicate-string */
import crypto from "node:crypto";
import * as config from "@opennextjs/aws/adapters/config/index.js";
import { NextConfig } from "@opennextjs/aws/adapters/config/index.js";
import {
  addOpenNextHeader,
  addRevalidatedHeader,
  constructNextUrl,
  convertBodyToReadableStream,
  convertFromQueryString,
  convertRes,
  convertToQuery,
  convertToQueryString,
  escapeRegex,
  fixCacheHeaderForHtmlPages,
  fixISRHeaders,
  fixSWRCacheHeader,
  getMiddlewareMatch,
  getUrlParts,
  invalidateCDNOnRequest,
  isExternal,
  isISRRevalidationRequest,
  normalizeLocationHeader,
  revalidateIfRequired,
  unescapeRegex,
} from "@opennextjs/aws/core/routing/util.js";
import { fromReadableStream } from "@opennextjs/aws/utils/stream.js";
import { vi } from "vitest";

vi.mock("@opennextjs/aws/adapters/config/index.js", () => ({
  NextConfig: {
    basePath: "",
  },
  HtmlPages: [],
  PrerenderManifest: {
    preview: {
      previewModeId: "preview-id",
    },
  },
}));

declare global {
  var __openNextAls: any;
  var lastModified: any;
  var openNextDebug: boolean;
  var openNextVersion: string;
  var cdnInvalidationHandler: any;
}

type Res = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

function createResponse(res: Partial<Res>) {
  return {
    statusCode: res.statusCode,
    getFixedHeaders: () => res.headers ?? {},
    body: res.body ?? "",
    getBody: () => Buffer.from(res.body ?? ""),
    _chunks: res.body ? [Buffer.from(res.body)] : [],
  };
}

describe("isExternal", () => {
  it("returns false for empty arguments", () => {
    expect(isExternal()).toBe(false);
  });

  it("returns false for relative path", () => {
    expect(isExternal("/relative", "localhost")).toBe(false);
  });

  it("returns true for absolute http url without host", () => {
    expect(isExternal("http://absolute.com/path")).toBe(true);
  });

  it("returns true for absolute https url without host", () => {
    expect(isExternal("https://absolute.com/path")).toBe(true);
  });

  it("returns true for absolute http url different host", () => {
    expect(isExternal("http://absolute.com/path", "local.com")).toBe(true);
  });

  it("returns true for absolute https url different host", () => {
    expect(isExternal("https://absolute.com/path", "local.com")).toBe(true);
  });

  it("returns false for absolute http url same host", () => {
    expect(isExternal("http://absolute.com/path", "absolute.com")).toBe(false);
  });

  it("returns false for absolute https url same host", () => {
    expect(isExternal("https://absolute.com/path", "absolute.com")).toBe(false);
  });

  it("returns true for absolute https url different host but same host in path", () => {
    expect(isExternal("https://absolute.com/local.com", "local.com")).toBe(
      true,
    );
  });

  it("returns false for same host with port", () => {
    expect(isExternal("https://localhost:3000/path", "localhost:3000")).toBe(
      false,
    );
  });

  it("returns true for different port on same hostname", () => {
    expect(isExternal("https://localhost:3001/path", "localhost:3000")).toBe(
      true,
    );
  });
});

describe("isISRRevalidationRequest", () => {
  it("is true with x-isr and the preview mode id", () => {
    expect(
      isISRRevalidationRequest({
        "x-isr": "1",
        "x-prerender-revalidate": "preview-id",
      }),
    ).toBe(true);
  });

  it.each([
    ["no header", {}],
    ["x-isr alone", { "x-isr": "1" }],
    [
      "a wrong preview mode id",
      { "x-isr": "1", "x-prerender-revalidate": "wrong" },
    ],
    ["the preview mode id alone", { "x-prerender-revalidate": "preview-id" }],
  ])("is false with %s", (_, headers: Record<string, string>) => {
    expect(isISRRevalidationRequest(headers)).toBe(false);
  });

  it("is false when the preview mode id is unknown", () => {
    const preview = config.PrerenderManifest!.preview;
    // @ts-expect-error - a build without a preview mode id
    config.PrerenderManifest!.preview = undefined;
    try {
      expect(isISRRevalidationRequest({ "x-isr": "1" })).toBe(false);
    } finally {
      config.PrerenderManifest!.preview = preview;
    }
  });
});

describe("convertFromQueryString", () => {
  it("converts empty string to empty object", () => {
    expect(convertFromQueryString("")).toEqual({});
  });

  it("converts query string with no value", () => {
    expect(convertFromQueryString("search")).toEqual({ search: "" });
  });

  it("converts query string with a value", () => {
    expect(convertFromQueryString("search=value")).toEqual({ search: "value" });
  });

  it("converts query string with multiple keys", () => {
    expect(convertFromQueryString("search=value&name=jo")).toEqual({
      search: "value",
      name: "jo",
    });
  });

  it("converts query string with multiple keys", () => {
    expect(convertFromQueryString("search=value&search=other")).toEqual({
      search: ["value", "other"],
    });
  });

  // Route matching receives the final repeated value, including bare values.
  // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L95-L100
  it("normalizes a bare repeated value to an empty string", () => {
    expect(convertFromQueryString("search=value&search")).toEqual({
      search: ["value", ""],
    });
  });

  it("decodes keys and values", () => {
    expect(
      convertFromQueryString(
        "brand=h%26m&q=hello+world&plus=%2B&na%20me=a%3Db&utf8=caf%C3%A9",
      ),
    ).toEqual({
      brand: "h&m",
      q: "hello world",
      plus: "+",
      "na me": "a=b",
      utf8: "caf\u00e9",
    });
  });

  it("preserves equals signs in values", () => {
    expect(convertFromQueryString("search=a=b=c")).toEqual({
      search: "a=b=c",
    });
  });

  // Match Next.js's URLSearchParams-based query conversion for malformed input.
  // https://github.com/vercel/next.js/blob/3439bde/packages/next/src/shared/lib/router/utils/querystring.ts#L34-L48
  it("decodes valid escapes alongside malformed percent-encoding", () => {
    expect(convertFromQueryString("q=hello%20world%&invalid=%E0%A4%A")).toEqual(
      {
        q: "hello world%",
        invalid: "\uFFFD%A",
      },
    );
  });
});

describe("getUrlParts", () => {
  describe("relative", () => {
    it("returns url parts for empty string", () => {
      expect(getUrlParts("", false)).toEqual({
        hash: "",
        hostname: "",
        pathname: "",
        protocol: "",
        queryString: "",
      });
    });

    it("returns url parts for /", () => {
      expect(getUrlParts("/", false)).toEqual({
        hash: "",
        hostname: "",
        pathname: "/",
        protocol: "",
        queryString: "",
      });
    });

    it("returns url parts", () => {
      expect(getUrlParts("/relative", false)).toEqual({
        hash: "",
        hostname: "",
        pathname: "/relative",
        protocol: "",
        queryString: "",
      });
    });

    it("returns url parts with query string", () => {
      expect(getUrlParts("/relative/path?query=1", false)).toEqual({
        hash: "",
        hostname: "",
        pathname: "/relative/path",
        protocol: "",
        queryString: "query=1",
      });
    });

    // For reference https://github.com/opennextjs/opennextjs-aws/issues/1217
    it("returns url parts for / with a query string", () => {
      expect(getUrlParts("/?ref=promo", false)).toEqual({
        hash: "",
        hostname: "",
        pathname: "/",
        protocol: "",
        queryString: "ref=promo",
      });
    });

    it("returns url parts for an empty query string", () => {
      expect(getUrlParts("/relative?", false)).toEqual({
        hash: "",
        hostname: "",
        pathname: "/relative",
        protocol: "",
        queryString: "",
      });
    });
  });

  describe("external", () => {
    it("throws for empty url", () => {
      expect(() => getUrlParts("", true)).toThrow();
    });

    it("throws for invalid url", () => {
      expect(() => getUrlParts("/relative", true)).toThrow();
    });

    it("returns url parts for /", () => {
      expect(getUrlParts("http://localhost/", true)).toEqual({
        hash: "",
        hostname: "localhost",
        pathname: "/",
        protocol: "http:",
        queryString: "",
      });
    });

    // For reference https://github.com/opennextjs/opennextjs-aws/issues/591
    it("returns url parts for / without trailing slash", () => {
      expect(getUrlParts("http://localhost", true)).toEqual({
        hash: "",
        hostname: "localhost",
        pathname: "",
        protocol: "http:",
        queryString: "",
      });
    });

    it("returns url parts", () => {
      expect(getUrlParts("https://localhost/relative", true)).toEqual({
        hash: "",
        hostname: "localhost",
        pathname: "/relative",
        protocol: "https:",
        queryString: "",
      });
    });

    it("returns url parts with query string", () => {
      expect(
        getUrlParts("http://localhost:3000/relative/path?query=1", true),
      ).toEqual({
        hash: "",
        hostname: "localhost:3000",
        pathname: "/relative/path",
        protocol: "http:",
        queryString: "query=1",
      });
    });

    // For reference https://github.com/opennextjs/opennextjs-aws/issues/1217
    it("returns url parts with a query string but no path", () => {
      expect(getUrlParts("https://localhost?query=1", true)).toEqual({
        hash: "",
        hostname: "localhost",
        pathname: "",
        protocol: "https:",
        queryString: "query=1",
      });
    });

    it("returns url parts for / with a query string", () => {
      expect(getUrlParts("https://localhost/?query=1", true)).toEqual({
        hash: "",
        hostname: "localhost",
        pathname: "/",
        protocol: "https:",
        queryString: "query=1",
      });
    });
  });
});

describe("convertRes", () => {
  it("convert a response with headers", async () => {
    const res = createResponse({
      statusCode: 400,
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({ hello: "world" }),
    });

    const result = convertRes(res);

    expect(result).toEqual(
      expect.objectContaining({
        type: "core",
        statusCode: 400,
        headers: {
          "content-type": "application/json",
        },
        isBase64Encoded: false,
      }),
    );
    expect(await fromReadableStream(result.body)).toEqual(
      res.getBody().toString(),
    );
  });

  it("convert a response with default status code", async () => {
    const res = createResponse({
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({ hello: "world" }),
    });

    const result = convertRes(res);

    expect(result).toEqual(
      expect.objectContaining({
        type: "core",
        statusCode: 200,
        headers: {
          "content-type": "application/json",
        },
        isBase64Encoded: false,
      }),
    );
    expect(await fromReadableStream(result.body)).toEqual(
      res.getBody().toString(),
    );
  });

  it("convert a response with base64 encoding", async () => {
    const res = createResponse({
      headers: {
        "content-type": "application/octet-stream",
      },
      body: Buffer.from(JSON.stringify({ hello: "world" })).toString("base64"),
    });

    const result = convertRes(res);

    expect(result).toEqual(
      expect.objectContaining({
        type: "core",
        statusCode: 200,
        headers: {
          "content-type": "application/octet-stream",
        },
        isBase64Encoded: true,
      }),
    );
    expect(await fromReadableStream(result.body)).toEqual(
      res.getBody().toString(),
    );
  });
});

describe("convertToQueryString", () => {
  it("returns an empty string for no queries", () => {
    const query = {};
    expect(convertToQueryString(query)).toBe("");
  });

  it("converts a single entry to one querystring parameter", () => {
    const query = { key: "value" };
    expect(convertToQueryString(query)).toBe("?key=value");
  });

  it("converts multiple distinct entries to a querystring parameter each", () => {
    const query = { key: "value", another: "value2" };
    expect(convertToQueryString(query)).toBe("?key=value&another=value2");
  });

  it("converts multi-value parameters to multiple key value pairs", () => {
    const query = { key: ["value1", "value2"] };
    expect(convertToQueryString(query)).toBe("?key=value1&key=value2");
  });

  it("converts mixed multi-value and single value parameters", () => {
    const query = { key: ["value1", "value2"], another: "value3" };
    expect(convertToQueryString(query)).toBe(
      "?key=value1&key=value2&another=value3",
    );
  });

  it("encodes decoded values", () => {
    const query = {
      key: ["value 1", "value2+something"],
      another: "a=b&c",
    };
    expect(convertToQueryString(query)).toBe(
      "?key=value+1&key=value2%2Bsomething&another=a%3Db%26c",
    );
  });

  it("round-trips a query parsed by convertToQuery", () => {
    const querystring = "brand=h%26m&name=by%252Eclara&q=a+b%3Dc&tag=x&tag=y";
    const roundTripped = convertToQueryString(convertToQuery(querystring));
    expect(convertToQuery(roundTripped.slice(1))).toEqual(
      convertToQuery(querystring),
    );
    expect(new URLSearchParams(roundTripped).get("brand")).toBe("h&m");
  });
});

describe("convertToQuery", () => {
  it("returns an empty object for empty string", () => {
    const querystring = "";
    expect(convertToQuery(querystring)).toEqual({});
  });

  it("converts a single querystring parameter to one query entry", () => {
    const querystring = "key=value";
    expect(convertToQuery(querystring)).toEqual({ key: "value" });
  });

  it("converts multiple distinct entries to an entry in the query", () => {
    const querystring = "key=value&another=value2";
    expect(convertToQuery(querystring)).toEqual({
      key: "value",
      another: "value2",
    });
  });

  it("converts multi-value parameters to an array in the query", () => {
    const querystring = "key=value1&key=value2";
    expect(convertToQuery(querystring)).toEqual({
      key: ["value1", "value2"],
    });
  });

  it("converts mixed multi-value and single value parameters", () => {
    const querystring = "key=value1&another=value2&key=value3";
    expect(convertToQuery(querystring)).toEqual({
      key: ["value1", "value3"],
      another: "value2",
    });
  });
});

describe("getMiddlewareMatch", () => {
  it("returns an empty list when root route not matched", () => {
    expect(getMiddlewareMatch({ middleware: {} })).toEqual([]);
  });

  it("returns an empty list when root matchers are empty", () => {
    expect(
      getMiddlewareMatch({
        middleware: {
          "/": {
            matchers: [],
          },
        },
      }),
    ).toEqual([]);
  });

  it("returns a list of regular expressions for each matcher on the root", () => {
    expect(
      getMiddlewareMatch({
        middleware: {
          "/": {
            matchers: [{ regexp: "/" }, { regexp: "/path" }],
          },
        },
      }),
    ).toEqual([/\//, /\/path/]);
  });
});

describe("regex", () => {
  describe("escapeRegex", () => {
    it.each([
      ["/a/(.)b", "/a/_µ1_b"],
      ["/a/(..)b", "/a/_µ2_b"],
      ["/a/b/(..)(..)c", "/a/b/_µ2__µ2_c"],
      ["/a/(...)b", "/a/_µ3_b"],
      ["/feed/(..)photo/[id]", "/feed/_µ2_photo/[id]"],
      ["?something=a+b", "?something=a_µ4_b"],
    ])(
      "should escape (.), (..), (...), + with _µ1_, _µ2_, _µ3_, _µ4_ - %s",
      (input, expected) => {
        const result = escapeRegex(input);
        expect(result).toBe(expected);
      },
    );

    it("should not escape plus for a path", () => {
      expect(escapeRegex("/:path+", { isPath: true })).toBe("/:path+");
    });
  });

  describe("unescapeRegex", () => {
    it.each([
      ["/a/_µ1_b", "/a/(.)b"],
      ["/a/_µ2_b", "/a/(..)b"],
      ["/a/b/_µ2__µ2_c", "/a/b/(..)(..)c"],
      ["/a/_µ3_b", "/a/(...)b"],
      ["/feed/_µ2_photo/[id]", "/feed/(..)photo/[id]"],
      ["?something=a_µ4_b", "?something=a+b"],
    ])(
      "should unescape _µ1_, _µ2_, _µ3_ with (.), (..), (...) - %s",
      (input, expected) => {
        const result = unescapeRegex(input);
        expect(result).toBe(expected);
      },
    );
  });

  it.each([
    "/a/(.)b",
    "/a/(..)b",
    "/a/b/(..)(..)b",
    "/a/(...)b",
    "/a/(....)b",
    "/some/path",
    "/some/file.json",
  ])("should escape and unescape %s", (input) => {
    const escaped = escapeRegex(input);
    const unescaped = unescapeRegex(escaped);
    expect(unescaped).toBe(input);
  });
});

describe("convertBodyToReadableStream", () => {
  it("returns undefined for GET requests", () => {
    const result = convertBodyToReadableStream("GET");
    expect(result).toEqual(undefined);
  });

  it("returns undefined for HEAD requests", () => {
    const result = convertBodyToReadableStream("HEAD");
    expect(result).toEqual(undefined);
  });

  it("returns undefined when body is undefined", () => {
    const result = convertBodyToReadableStream("POST");
    expect(result).toEqual(undefined);
  });

  it("returns readable stream for when body is provided", async () => {
    const result = convertBodyToReadableStream("PUT", Buffer.from("body"));
    expect(await fromReadableStream(result as any)).toEqual("body");
  });
});

describe.skip("proxyRequest won't be tested as it is better suited for e2e tests", () => {});

describe("fixCacheHeaderForHtmlPages", () => {
  beforeEach(() => {
    config.HtmlPages.splice(0, config.HtmlPages.length);
  });

  it("should set cache-control header for /404 page", () => {
    const headers: Record<string, string> = {};
    fixCacheHeaderForHtmlPages(
      {
        rawPath: "/404",
      },
      headers,
    );

    expect(headers["cache-control"]).toBe(
      "private, no-cache, no-store, max-age=0, must-revalidate",
    );
  });

  it("should set cache-control header for /500 page", () => {
    const headers: Record<string, string> = {};
    fixCacheHeaderForHtmlPages(
      {
        rawPath: "/500",
      },
      headers,
    );

    expect(headers["cache-control"]).toBe(
      "private, no-cache, no-store, max-age=0, must-revalidate",
    );
  });

  it("should set cache-control header for html page", () => {
    const headers: Record<string, string> = {};
    config.HtmlPages.push("/my-html-page");

    fixCacheHeaderForHtmlPages(
      {
        rawPath: "/my-html-page",
        headers: {},
      },
      headers,
    );

    expect(headers["cache-control"]).toBe(
      "public, max-age=0, s-maxage=31536000, must-revalidate",
    );
  });

  it("should not add cache-control header for html page but with an `x-middleware-prefetch` header", () => {
    const headers: Record<string, string> = {};
    config.HtmlPages.push("/my-html-page");

    fixCacheHeaderForHtmlPages(
      {
        rawPath: "/my-html-page",
        headers: {
          "x-middleware-prefetch": "1",
        },
      },
      headers,
    );

    expect(headers).not.toHaveProperty("cache-control");
  });

  it("should not add cache-control header for non html page", () => {
    const headers: Record<string, string> = {};

    fixCacheHeaderForHtmlPages(
      {
        rawPath: "/not-html-page",
        headers: {},
      },
      headers,
    );

    expect(headers).not.toHaveProperty("cache-control");
  });

  it("should add cache-control header for html page with default i18n", () => {
    const headers: Record<string, string> = {};
    config.HtmlPages.push("/en/my-html-page");
    config.NextConfig.i18n = {
      defaultLocale: "en",
      locales: ["en", "fr"],
    };

    fixCacheHeaderForHtmlPages(
      {
        rawPath: "/my-html-page",
        cookies: {},
        headers: {},
      },
      headers,
    );

    expect(headers["cache-control"]).toBe(
      "public, max-age=0, s-maxage=31536000, must-revalidate",
    );

    config.NextConfig.i18n = undefined;
  });

  it("should add cache-control header for html page with locale", () => {
    const headers: Record<string, string> = {};
    config.HtmlPages.push("/en/my-html-page");
    config.HtmlPages.push("/fr/my-html-page");

    fixCacheHeaderForHtmlPages(
      {
        rawPath: "/en/my-html-page",
        cookies: {},
        headers: {
          "accept-language": "fr",
        },
      },
      headers,
    );

    expect(headers["cache-control"]).toBe(
      "public, max-age=0, s-maxage=31536000, must-revalidate",
    );
  });

  describe.each([
    {
      name: "trailingSlash: false",
      nextConfig: { trailingSlash: false },
      trailingSlashes: [false],
    },
    {
      name: "trailingSlash: true",
      nextConfig: { trailingSlash: true },
      trailingSlashes: [true],
    },
    {
      name: "skipTrailingSlashRedirect: true",
      nextConfig: { skipTrailingSlashRedirect: true },
      trailingSlashes: [false, true],
    },
  ])("with $name", ({ nextConfig, trailingSlashes }) => {
    describe.each([
      { basePath: "", name: "without basePath" },
      { basePath: "/base", name: "with basePath" },
    ])("$name", ({ basePath }) => {
      const htmlPageCacheControl =
        "public, max-age=0, s-maxage=31536000, must-revalidate";
      const errorCacheControl =
        "private, no-cache, no-store, max-age=0, must-revalidate";

      /**
       * Returns the path of a request as served for the trailing slash config.
       *
       * @param path The path, without the basePath
       * @param trailingSlash Whether the path ends with a slash
       * @returns The path, with the basePath
       */
      function toRawPath(path: string, trailingSlash: boolean) {
        const rawPath = `${basePath}${path === "/" ? "" : path}` || "/";
        return trailingSlash && !rawPath.endsWith("/")
          ? `${rawPath}/`
          : rawPath;
      }

      /**
       * Returns the cache-control header set for a request.
       *
       * @param rawPath The path of the request
       * @param requestHeaders The headers of the request
       * @param cookies The cookies of the request
       * @returns The cache-control header, `undefined` when not set
       */
      function getCacheControl(
        rawPath: string,
        requestHeaders: Record<string, string> = {},
        cookies: Record<string, string> = {},
      ) {
        const headers: Record<string, string> = {};
        fixCacheHeaderForHtmlPages(
          { rawPath, cookies, headers: requestHeaders } as any,
          headers,
        );
        return headers["cache-control"];
      }

      beforeEach(() => {
        Object.assign(config.NextConfig, nextConfig, { basePath });
      });

      afterEach(() => {
        Object.assign(config.NextConfig, {
          basePath: "",
          i18n: undefined,
          trailingSlash: undefined,
          skipTrailingSlashRedirect: undefined,
        });
      });

      it.each(trailingSlashes)(
        "should set cache-control header for the home page (trailing slash: %s)",
        (trailingSlash) => {
          config.HtmlPages.push("/");

          expect(getCacheControl(toRawPath("/", trailingSlash))).toBe(
            htmlPageCacheControl,
          );
        },
      );

      it.each(trailingSlashes)(
        "should set cache-control header for a nested page (trailing slash: %s)",
        (trailingSlash) => {
          config.HtmlPages.push("/blog/post");

          expect(getCacheControl(toRawPath("/blog/post", trailingSlash))).toBe(
            htmlPageCacheControl,
          );
        },
      );

      it.each(trailingSlashes)(
        "should not set cache-control header for a non html page (trailing slash: %s)",
        (trailingSlash) => {
          config.HtmlPages.push("/blog/post");

          expect(
            getCacheControl(toRawPath("/blog/other", trailingSlash)),
          ).toBeUndefined();
        },
      );

      it.each(trailingSlashes)(
        "should not set cache-control header for a prefetch request (trailing slash: %s)",
        (trailingSlash) => {
          config.HtmlPages.push("/blog/post");

          expect(
            getCacheControl(toRawPath("/blog/post", trailingSlash), {
              "x-middleware-prefetch": "1",
            }),
          ).toBeUndefined();
        },
      );

      it.each(trailingSlashes)(
        "should set cache-control header for the error pages requested directly (trailing slash: %s)",
        (trailingSlash) => {
          config.HtmlPages.push("/404", "/500");

          expect(getCacheControl(toRawPath("/404", trailingSlash))).toBe(
            errorCacheControl,
          );
          expect(getCacheControl(toRawPath("/500", trailingSlash))).toBe(
            errorCacheControl,
          );
        },
      );

      it("should set cache-control header for the requests rewritten to the error pages", () => {
        // The rewritten path has no basePath
        config.HtmlPages.push("/404", "/500");

        expect(getCacheControl("/404")).toBe(errorCacheControl);
        expect(getCacheControl("/500")).toBe(errorCacheControl);
      });

      it.each(trailingSlashes)(
        "should set cache-control header for the localized error pages (trailing slash: %s)",
        (trailingSlash) => {
          config.NextConfig.i18n = {
            defaultLocale: "en",
            locales: ["en", "fr"],
          };
          config.HtmlPages.push("/en/404", "/fr/404", "/en/500", "/fr/500");

          for (const path of ["/404", "/500", "/en/404", "/fr/500"]) {
            expect(getCacheControl(toRawPath(path, trailingSlash))).toBe(
              errorCacheControl,
            );
          }
        },
      );

      it.each(trailingSlashes)(
        "should set cache-control header for the localized home pages (trailing slash: %s)",
        (trailingSlash) => {
          config.NextConfig.i18n = {
            defaultLocale: "en",
            locales: ["en", "fr"],
          };
          config.HtmlPages.push("/en", "/fr");

          expect(getCacheControl(toRawPath("/en", trailingSlash))).toBe(
            htmlPageCacheControl,
          );
          expect(getCacheControl(toRawPath("/fr", trailingSlash))).toBe(
            htmlPageCacheControl,
          );
        },
      );

      it.each(trailingSlashes)(
        "should not set cache-control header for the root with locale detection (trailing slash: %s)",
        (trailingSlash) => {
          config.NextConfig.i18n = {
            defaultLocale: "en",
            locales: ["en", "fr"],
          };
          config.HtmlPages.push("/en", "/fr");
          const rawPath = toRawPath("/", trailingSlash);

          expect(getCacheControl(rawPath)).toBeUndefined();
          expect(
            getCacheControl(rawPath, { "accept-language": "fr" }),
          ).toBeUndefined();
          expect(
            getCacheControl(rawPath, {}, { NEXT_LOCALE: "fr" }),
          ).toBeUndefined();
        },
      );

      it.each(trailingSlashes)(
        "should set cache-control header for the root without locale detection (trailing slash: %s)",
        (trailingSlash) => {
          config.NextConfig.i18n = {
            defaultLocale: "en",
            locales: ["en", "fr"],
            localeDetection: false,
          };
          config.HtmlPages.push("/en", "/fr");

          expect(
            getCacheControl(toRawPath("/", trailingSlash), {
              "accept-language": "fr",
            }),
          ).toBe(htmlPageCacheControl);
        },
      );

      it.each(trailingSlashes)(
        "should set cache-control header for a localized nested page (trailing slash: %s)",
        (trailingSlash) => {
          config.NextConfig.i18n = {
            defaultLocale: "en",
            locales: ["en", "fr"],
          };
          config.HtmlPages.push("/en/blog/post", "/fr/blog/post");

          expect(getCacheControl(toRawPath("/blog/post", trailingSlash))).toBe(
            htmlPageCacheControl,
          );
          expect(
            getCacheControl(toRawPath("/fr/blog/post", trailingSlash)),
          ).toBe(htmlPageCacheControl);
          expect(
            getCacheControl(toRawPath("/fr/blog/other", trailingSlash)),
          ).toBeUndefined();
        },
      );

      if (basePath) {
        it.each(trailingSlashes)(
          "should not set cache-control header for a page outside of the basePath (trailing slash: %s)",
          (trailingSlash) => {
            config.HtmlPages.push("/", "/blog/post");
            const suffix = trailingSlash ? "/" : "";

            expect(getCacheControl(`/blog/post${suffix}`)).toBeUndefined();
            expect(getCacheControl(`/based${suffix}`)).toBeUndefined();
            expect(
              getCacheControl(`/based/blog/post${suffix}`),
            ).toBeUndefined();
          },
        );
      }
    });
  });
});

describe("fixSWRCacheHeader", () => {
  it("should do nothing when cache-control header is undefined", () => {
    const headers: Record<string, string> = {};
    fixSWRCacheHeader(headers);

    expect(headers).toEqual({});
  });

  it("should replace incorrect stale-while-revalidate directive", () => {
    const headers: Record<string, string> = {
      "cache-control": "stale-while-revalidate",
    };
    fixSWRCacheHeader(headers);

    expect(headers).toEqual({
      "cache-control": "stale-while-revalidate=2592000",
    });
  });

  it("should replace incorrect stale-while-revalidate directive across multiple headers", () => {
    const headers: Record<string, string | string[]> = {
      "cache-control": ["max-age=0", "stale-while-revalidate"],
    };
    fixSWRCacheHeader(headers);

    expect(headers).toEqual({
      "cache-control": "max-age=0,stale-while-revalidate=2592000",
    });
  });

  it("should not replace correctly set stale-while-revalidate directive", () => {
    const headers: Record<string, string> = {
      "cache-control": "stale-while-revalidate=123",
    };
    fixSWRCacheHeader(headers);

    expect(headers).toEqual({
      "cache-control": "stale-while-revalidate=123",
    });
  });
});

describe("addRevalidatedHeader", () => {
  it.each([
    [true, { "x-opennext-revalidated": "1" }],
    [false, {}],
    [undefined, {}],
  ])("with isISRRevalidation %s", (isISRRevalidation, expected) => {
    globalThis.__openNextAls = {
      getStore: () => ({ isISRRevalidation }),
    };
    const headers = {};
    addRevalidatedHeader(headers);
    expect(headers).toEqual(expected);
  });

  it("adds nothing outside of a request", () => {
    globalThis.__openNextAls = { getStore: () => undefined };
    const headers = {};
    addRevalidatedHeader(headers);
    expect(headers).toEqual({});
  });
});

describe("addOpenNextHeader", () => {
  beforeEach(() => {
    delete config.NextConfig.poweredByHeader;
    globalThis.openNextDebug = false;
    globalThis.openNextVersion = "1.0.0";
    globalThis.__openNextAls = {
      getStore: () => ({
        requestId: "123",
      }),
    };
  });

  it("should add OpenNext header when poweredByHeader is enabled", () => {
    const headers: Record<string, string> = {};
    config.NextConfig.poweredByHeader = true;

    addOpenNextHeader(headers);

    expect(headers["X-OpenNext"]).toBe("1");
  });

  it("should not add OpenNext header when poweredByHeader is undefined", () => {
    const headers: Record<string, string> = {};
    addOpenNextHeader(headers);
    expect(headers["X-OpenNext"]).toBeUndefined();
  });

  it("should add OpenNext debug headers when openNextDebug is enabled", () => {
    const headers: Record<string, string> = {};

    globalThis.openNextDebug = true;

    addOpenNextHeader(headers);

    expect(headers["X-OpenNext-Version"]).toBe("1.0.0");
    expect(headers["X-OpenNext-RequestId"]).toBe("123");
  });

  it("should not add OpenNext debug headers when openNextDebug is disabled", () => {
    const headers: Record<string, string> = {};

    addOpenNextHeader(headers);

    expect(headers).not.toHaveProperty("X-OpenNext-Version");
    expect(headers).not.toHaveProperty("X-OpenNext-RequestId");
  });
});

describe("revalidateIfRequired", () => {
  const sendMock = vi.fn();

  beforeEach(() => {
    globalThis.queue = {
      send: sendMock,
      name: "mock",
    };

    globalThis.__openNextAls = {
      getStore: vi.fn(),
    };
  });

  it("should not send to queue when x-nextjs-cache is not present", async () => {
    const headers: Record<string, string> = {};
    await revalidateIfRequired("localhost", "/path", headers);

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("should send to queue when x-nextjs-cache is STALE", async () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "STALE",
    };
    await revalidateIfRequired("localhost", "/path", headers);

    expect(sendMock).toHaveBeenCalledWith({
      MessageBody: {
        host: "localhost",
        url: "/path",
        eTag: expect.any(String),
        lastModified: expect.any(Number),
      },
      MessageDeduplicationId: expect.any(String),
      MessageGroupId: expect.any(String),
    });
  });

  it("should dedupe on the path, the time of the entry and the etag", async () => {
    sendMock.mockClear();
    globalThis.__openNextAls.getStore.mockReturnValue({
      lastModified: 1000,
      isStale: true,
    });
    await revalidateIfRequired("localhost", "/path", { etag: "etag" });

    const [[message]] = sendMock.mock.calls;
    expect(message.MessageBody.lastModified).toBe(1000);
    expect(message.MessageDeduplicationId).toBe(
      crypto.createHash("md5").update("/path-1000-etag").digest("hex"),
    );
  });

  it("should send to queue when Next.js served a stale entry", async () => {
    // Next.js does not set x-nextjs-cache on a response with a postponed part
    const headers: Record<string, string> = {
      "x-nextjs-postponed": "1",
    };
    sendMock.mockClear();
    globalThis.__openNextAls.getStore.mockReturnValue({
      lastModified: 1000,
      isStale: true,
    });
    await revalidateIfRequired("localhost", "/path", headers);

    expect(sendMock).toHaveBeenCalledWith({
      MessageBody: {
        host: "localhost",
        url: "/path",
        eTag: expect.any(String),
        lastModified: 1000,
      },
      MessageDeduplicationId: expect.any(String),
      MessageGroupId: expect.any(String),
    });
  });

  it.each([
    { name: "a fresh entry", store: { lastModified: 1000, isStale: false } },
    // i.e. an expired entry, rendered again by Next.js
    { name: "no entry", store: { lastModified: 1000 } },
  ])(
    "should not send to queue when Next.js served $name",
    async ({ store }) => {
      const headers: Record<string, string> = {
        "x-nextjs-postponed": "1",
      };
      sendMock.mockClear();
      globalThis.__openNextAls.getStore.mockReturnValue(store);
      await revalidateIfRequired("localhost", "/path", headers);

      expect(sendMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    { name: "x-nextjs-cache: STALE", headers: { "x-nextjs-cache": "STALE" } },
    // Next.js served a stale entry without reporting it in x-nextjs-cache
    { name: "a postponed response", headers: { "x-nextjs-postponed": "1" } },
  ])(
    "should not send to queue while handling a revalidation with $name",
    async ({ headers }) => {
      sendMock.mockClear();
      globalThis.__openNextAls.getStore.mockReturnValue({
        isISRRevalidation: true,
        isStale: true,
      });
      await revalidateIfRequired("localhost", "/path", headers);

      expect(sendMock).not.toHaveBeenCalled();
    },
  );

  it("should not throw when send fails", async () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "STALE",
    };
    sendMock.mockRejectedValueOnce(new Error("Failed to send"));
    await revalidateIfRequired("localhost", "/path", headers);

    expect(sendMock).toHaveBeenCalledWith({
      MessageBody: {
        host: "localhost",
        url: "/path",
        eTag: expect.any(String),
        lastModified: expect.any(Number),
      },
      MessageDeduplicationId: expect.any(String),
      MessageGroupId: expect.any(String),
    });
  });
});

describe("fixISRHeaders", () => {
  beforeEach(() => {
    vi.useFakeTimers().setSystemTime("2024-01-02T00:00:00Z");
    globalThis.__openNextAls = {
      getStore: () => ({
        lastModified: new Date("2024-01-01T12:00:00Z").getTime(),
      }),
    };
  });

  it("should set cache-control directive to must-revalidate when x-nextjs-cache is REVALIDATED", () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "REVALIDATED",
      "cache-control": "s-maxage=10, stale-while-revalidate=86400",
    };
    fixISRHeaders(headers);

    expect(headers["cache-control"]).toBe(
      "private, no-cache, no-store, max-age=0, must-revalidate",
    );
  });

  it("should set cache-control directive to stale-while-revalidate when x-nextjs-cache is HIT", () => {
    const headers: Record<string, string> = {
      "cache-control": "s-maxage=86400", // 1 day
      "x-nextjs-cache": "HIT",
    };
    fixISRHeaders(headers);

    expect(headers["cache-control"]).toBe(
      "s-maxage=43200, stale-while-revalidate=2592000", // 12 hours due to time remaining
    );
  });

  it("should set cache-control directive to stale-while-revalidate when x-nextjs-cache is STALE", () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "STALE",
      "cache-control": "s-maxage=86400", // 1 day
    };
    fixISRHeaders(headers);

    expect(headers["cache-control"]).toBe(
      "s-maxage=2, stale-while-revalidate=2592000",
    );
  });

  it("should not modify cache-control when cache-control is missing", () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "HIT",
    };
    fixISRHeaders(headers);

    expect(headers["cache-control"]).toBeUndefined();
  });

  it("should not modify cache-control when cache-control has no s-maxage", () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "HIT",
      "cache-control": "private, max-age=0",
    };
    fixISRHeaders(headers);

    expect(headers["cache-control"]).toBe("private, max-age=0");
  });
});

describe("invalidateCDNOnRequest", () => {
  beforeEach(() => {
    globalThis.cdnInvalidationHandler = {
      invalidatePaths: vi.fn(),
    };
  });

  it("should not call invalidatePaths when x-nextjs-cache is not REVALIDATED", async () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "HIT",
    };
    await invalidateCDNOnRequest(
      {
        internalEvent: {
          headers: {},
        },
        initialURL: "http://localhost/path",
      },
      headers,
    );

    expect(
      globalThis.cdnInvalidationHandler.invalidatePaths,
    ).not.toHaveBeenCalled();
  });

  it("should not call invalidatePaths when x-nextjs-cache is REVALIDATED but on ISR request", async () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "REVALIDATED",
    };
    await invalidateCDNOnRequest(
      {
        internalEvent: {
          rawPath: "/path",
          headers: {
            "x-isr": "1",
            "x-prerender-revalidate": "preview-id",
          },
        },
        initialURL: "http://localhost/path",
      },
      headers,
    );

    expect(
      globalThis.cdnInvalidationHandler.invalidatePaths,
    ).not.toHaveBeenCalled();
  });

  it("should call invalidatePaths when x-nextjs-cache is REVALIDATED", async () => {
    const headers: Record<string, string> = {
      "x-nextjs-cache": "REVALIDATED",
    };
    await invalidateCDNOnRequest(
      {
        internalEvent: {
          rawPath: "/path",
          headers: {},
        },
        resolvedRoutes: [
          {
            type: "app",
            route: "/path",
          },
        ],
        initialURL: "http://localhost/path",
      },
      headers,
    );

    expect(
      globalThis.cdnInvalidationHandler.invalidatePaths,
    ).toHaveBeenCalledWith([
      {
        initialPath: "/path",
        rawPath: "/path",
        resolvedRoutes: [
          {
            type: "app",
            route: "/path",
          },
        ],
      },
    ]);
  });
});

describe("constructNextUrl", () => {
  it("should construct next url without a basePath", () => {
    const result = constructNextUrl("http://localhost", "/path");
    expect(result).toBe("http://localhost/path");
  });

  it("should construct next url with a basePath", () => {
    vi.spyOn(NextConfig, "basePath", "get").mockReturnValue("/base");
    const result = constructNextUrl("http://localhost", "/path");
    expect(result).toBe("http://localhost/base/path");
  });
});

describe("normalizeLocationHeader", () => {
  it("should normalize relative location header", () => {
    const result = normalizeLocationHeader(
      "http://localhost:3000/path",
      "http://localhost:3000",
    );
    expect(result).toBe("/path");
  });

  it("should not change absolute location header", () => {
    const result = normalizeLocationHeader(
      "https://opennext.js.org/aws",
      "http://localhost:3000",
    );
    expect(result).toBe("https://opennext.js.org/aws");
  });

  it("should normalize relative location with query parameters", () => {
    const result = normalizeLocationHeader(
      "http://localhost:3000/path?query=1",
      "http://localhost:3000",
    );
    expect(result).toBe("/path?query=1");
  });

  it("should normalize and encode special characters in location header", () => {
    const result = normalizeLocationHeader(
      "http://localhost:3000/about?query=æøå!&",
      "http://localhost:3000",
      true,
    );
    expect(result).toBe("/about?query=%C3%A6%C3%B8%C3%A5!");
  });

  it("should normalize and respect already encoded characters in location header", () => {
    const result = normalizeLocationHeader(
      "http://localhost:3000/path?query=test%2F%2F",
      "http://localhost:3000",
      true,
    );
    expect(result).toBe("/path?query=test%2F%2F");
  });

  it("should preserve multiple query parameters in location header", () => {
    const result = normalizeLocationHeader(
      "http://localhost:3000/path?query1=value1&query2=value2&query1=value3&query2=value4&random=randomvalue",
      "http://localhost:3000",
      true,
    );
    expect(result).toBe(
      "/path?query1=value1&query1=value3&query2=value2&query2=value4&random=randomvalue",
    );
  });

  it("should return absolute URL correctly when the base URL is different", () => {
    const result = normalizeLocationHeader(
      "https://example.com/path?query=1",
      "http://localhost:3000",
    );
    expect(result).toBe("https://example.com/path?query=1");
  });
});
