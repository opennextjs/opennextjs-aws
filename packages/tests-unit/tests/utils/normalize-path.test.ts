import {
  decodePathParams,
  isFilePath,
  normalizePathEncoding,
} from "@opennextjs/aws/utils/normalize-path.js";

describe("normalizePathEncoding", () => {
  it.each([
    ["/", "/"],
    ["/docs/secret", "/docs/secret"],
    ["/docs/s%65cret", "/docs/secret"],
    ["/%64%6f%63%73/%73%65%63%72%65%74", "/docs/secret"],
    ["/%64%6F%63%73/%73%65%63%72%65%74", "/docs/secret"],
    ["/%41%5A%61%7A%30%39%2D%2E%5F%7E", "/AZaz09-._~"],
    ["/docs/s%65cret/%2Fpage%3F", "/docs/secret/%2Fpage%3F"],
  ])("should decode the unreserved characters of %s", (path, expected) => {
    expect(normalizePathEncoding(path)).toBe(expected);
  });

  it("should decode every unreserved character and uppercase the other escapes", () => {
    const unreserved = /^[A-Za-z0-9\-._~]$/;
    for (let code = 0; code < 256; code++) {
      const hex = code.toString(16).padStart(2, "0").toUpperCase();
      const char = String.fromCharCode(code);
      for (const sequence of [`%${hex.toLowerCase()}`, `%${hex}`]) {
        expect(normalizePathEncoding(`/a${sequence}b`)).toBe(
          unreserved.test(char) ? `/a${char}b` : `/a%${hex}b`,
        );
      }
    }
  });

  it.each([
    // Path delimiters
    "/a%2Fb",
    "/a%5Cb",
    "/a%3Fb",
    "/a%23b",
    // Other reserved characters
    "/a%21%24%26%27%28%29%2A%2B%2C%3B%3D%3A%40b",
    "/a%5B%5Db",
    // Characters that can not be in a pathname
    "/a%20b",
    "/a%00b",
    "/caf%C3%A9",
    // Not a valid UTF-8 sequence
    "/a%FFb",
  ])("should not decode the other escapes of %s", (path) => {
    expect(normalizePathEncoding(path)).toBe(path);
  });

  it.each([
    ["/a%2fb", "/a%2Fb"],
    ["/a%5cb", "/a%5Cb"],
    ["/caf%c3%a9", "/caf%C3%A9"],
    ["/caf%C3%a9", "/caf%C3%A9"],
    ["/a%ffb", "/a%FFb"],
  ])("should uppercase the other escapes of %s", (path, expected) => {
    expect(normalizePathEncoding(path)).toBe(expected);
  });

  it.each([
    ["/%2561", "/%2561"],
    ["/%25%36%31", "/%2561"],
    ["/%252F", "/%252F"],
    ["/%25%32%46", "/%252F"],
  ])("should not decode %s twice", (path, expected) => {
    expect(normalizePathEncoding(path)).toBe(expected);
    expect(decodeURIComponent(expected)).toBe(decodeURIComponent(path));
  });

  it.each(["/a b", "/a\\b", "/café", "/a[b]", "/a//b/", "/a/../b"])(
    "should return the characters that are not escapes as is in %s",
    (path) => {
      expect(normalizePathEncoding(path)).toBe(path);
    },
  );

  it("should be idempotent", () => {
    const normalized = normalizePathEncoding("/%61%2f%25%36%31%c3%a9/%40%7E");

    expect(normalized).toBe("/a%2F%2561%C3%A9/%40~");
    expect(normalizePathEncoding(normalized)).toBe(normalized);
  });

  it.each(["/%", "/%A", "/%ZZ", "/%61%ZZ", "/%%361", "/%61dmin/%"])(
    "should return %s as is when a `%%` does not start an escape",
    (path) => {
      expect(normalizePathEncoding(path)).toBe(path);
    },
  );
});

describe("decodePathParams", () => {
  it.each([
    ["/learn/Finance/bitcoin", "/learn/Finance/bitcoin"],
    ["/learn/Finance%20101/bitcoin", "/learn/Finance 101/bitcoin"],
    ["/learn/Pr%C3%A9sentation", "/learn/Présentation"],
    ["/learn/Fin%61nce", "/learn/Finance"],
    ["/learn/Finance%2520101", "/learn/Finance%20101"],
  ])("should decode %s", (path, expected) => {
    expect(decodePathParams(path)).toBe(expected);
  });

  it.each([
    ["/learn/a%2Fb", "/learn/a%2Fb"],
    ["/learn/a%2fb", "/learn/a%2Fb"],
    ["/learn/a%23b", "/learn/a%23b"],
    ["/learn/a%3Fb", "/learn/a%3Fb"],
    ["/learn/%61%2F%62", "/learn/a%2Fb"],
  ])("should keep path delimiters encoded in %s", (path, expected) => {
    expect(decodePathParams(path)).toBe(expected);
  });

  it("should throw on a malformed escape sequence", () => {
    expect(() => decodePathParams("/learn/%E0%A4%A")).toThrow(URIError);
  });
});

// https://github.com/vercel/next.js/blob/324b297/packages/next/src/lib/load-custom-routes.ts#L791-L849
describe("isFilePath", () => {
  it.each([
    "/docs/v1.2",
    "/files/report.pdf",
    "/a~.txt",
    "/a@.txt",
    "/a..b",
    "/nl/api/data.json",
    "/.well-known/apple.json",
    "docs.json",
  ])("%s looks like a file", (path) => {
    expect(isFilePath(path)).toBe(true);
  });

  it.each([
    "/",
    "/docs",
    "/a.b/c",
    "/.env",
    "/a.b-c",
    "/a.",
    "/.well-known/apple-app-site-association",
  ])("%s does not look like a file", (path) => {
    expect(isFilePath(path)).toBe(false);
  });
});
