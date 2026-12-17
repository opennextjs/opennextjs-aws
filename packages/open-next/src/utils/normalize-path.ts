import path from "node:path";

export function normalizePath(path: string) {
  return path.replace(/\\/g, "/");
}

// See: https://github.com/vercel/next.js/blob/3ecf087f10fdfba4426daa02b459387bc9c3c54f/packages/next/src/shared/lib/utils.ts#L348
export function normalizeRepeatedSlashes(url: URL) {
  const urlNoQuery = url.host + url.pathname;
  return `${url.protocol}//${urlNoQuery
    .replace(/\\/g, "/")
    .replace(/\/\/+/g, "/")}${url.search}`;
}

/**
 * Returns whether the last segment of a path looks like a file name (e.g. `/docs/v1.2`).
 *
 * The definition is the one of the `:file` internal redirect of Next.js: a `.` followed by word characters ends
 * the last segment, after at least one character.
 * See: https://github.com/vercel/next.js/blob/324b297/packages/next/src/lib/load-custom-routes.ts#L791-L849
 *
 * With `trailingSlash`, the canonical form of such a path has no trailing `/`: it is not redirected to add one,
 * `/docs/v1.2/` is redirected to remove it, and nothing that targets the path (the page path of a data request, a
 * revalidation, a forwarded Server Action) adds one. Every other path gets a trailing `/`, including the ones that
 * Next.js leaves as they are (`/.well-known/*`, or a last segment like `.env`), so that every path has a single
 * canonical form.
 *
 * @param path The path
 * @returns Whether the last segment of the path looks like a file name
 */
export function isFilePath(path: string): boolean {
  return /(?:^|\/)[^/]+\.\w+$/.test(path);
}

/**
 * Percent-encodes the path delimiters of a decoded path segment.
 *
 * See: https://github.com/vercel/next.js/blob/3403955/packages/next/src/shared/lib/router/utils/escape-path-delimiters.ts#L2-L10
 *
 * @param segment The decoded path segment
 * @param escapeEncoded Whether to also escape already encoded delimiters (e.g. `%2F`)
 * @returns The segment with its delimiters encoded
 */
function escapePathDelimiters(
  segment: string,
  escapeEncoded?: boolean,
): string {
  return segment.replace(
    new RegExp(`([/#?]${escapeEncoded ? "|%(2f|23|3f|5c)" : ""})`, "gi"),
    (char: string) => encodeURIComponent(char),
  );
}

/**
 * Decodes a pathname the way Next.js does to key prerendered routes.
 *
 * Each segment is decoded while path delimiters (e.g. `%2F`) stay encoded,
 * so that an encoded delimiter does not split a segment.
 * Decoding must be atomic, as in Next.js: partially decoding a malformed path
 * could select a different route than the one Next.js would select.
 *
 * See: https://github.com/vercel/next.js/blob/3403955/packages/next/src/server/lib/router-utils/decode-path-params.ts#L11-L26
 *
 * @param pathname The percent-encoded pathname
 * @returns The decoded pathname
 * @throws {URIError} When the pathname contains a malformed escape sequence
 */
export function decodePathParams(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) => escapePathDelimiters(decodeURIComponent(segment), true))
    .join("/");
}

// The unreserved characters of RFC 3986.
const UNRESERVED_CHAR_REGEX = /^[A-Za-z0-9\-._~]$/;

/**
 * Normalizes the percent-encoding of a pathname.
 *
 * Equivalent pathnames are normalized to the same pathname (see https://datatracker.ietf.org/doc/html/rfc3986#section-6.2.2):
 * - the encoded unreserved characters are decoded, e.g. `/docs/s%65cret` -> `/docs/secret`,
 * - the other escapes are uppercased, e.g. `/caf%c3%a9` -> `/caf%C3%A9`.
 *
 * The other escapes are not decoded:
 * - the reserved characters (e.g. `%2F`, `%3F`, `%40`), decoding them can change the meaning of the pathname,
 * - `%25`, decoding it could create an escape (`%2561` would become `%61`),
 * - the characters that can not be in a pathname (e.g. `%20`, `%C3%A9`).
 *
 * A pathname with a `%` that does not start an escape is returned as is:
 * decoding the escapes that follow could create an escape (`%%361` would become `%61`).
 *
 * @param pathname The percent-encoded pathname
 * @returns The pathname with its unreserved characters decoded and its other escapes uppercased
 */
export function normalizePathEncoding(pathname: string): string {
  if (/%(?![0-9a-f]{2})/i.test(pathname)) {
    return pathname;
  }
  return pathname.replace(/%[0-9a-f]{2}/gi, (sequence) => {
    const char = String.fromCharCode(Number.parseInt(sequence.slice(1), 16));
    return UNRESERVED_CHAR_REGEX.test(char) ? char : sequence.toUpperCase();
  });
}

export function getMonorepoRelativePath(relativePath = "../.."): string {
  return path.join(
    globalThis.monorepoPackagePath
      .split("/")
      .filter(Boolean)
      .map(() => "..")
      .join("/"),
    relativePath,
  );
}
