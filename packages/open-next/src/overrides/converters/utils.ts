import cookieParser from "cookie";
import { getQueryFromIterator } from "http/util.js";

export function removeUndefinedFromQuery(
  query: Record<string, string | string[] | undefined>,
) {
  const newQuery: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      newQuery[key] = value;
    }
  }
  return newQuery;
}

/**
 * Extract the host from the headers (default to "on")
 *
 * @param headers
 * @returns The host
 */
export function extractHostFromHeaders(
  headers: Record<string, string>,
): string {
  return headers["x-forwarded-host"] ?? headers.host ?? "on";
}

/**
 * Get the query object from an URLSearchParams
 *
 * @param searchParams
 * @returns
 */
export function getQueryFromSearchParams(searchParams: URLSearchParams) {
  return getQueryFromIterator(searchParams.entries());
}

/**
 * Parse the request cookie header.
 *
 * Multiple cookie headers must be joined with `"; "` beforehand.
 * The first value of a duplicate cookie wins, like in Next.js.
 *
 * @param cookieHeader The `cookie` header value
 * @returns The cookies, `{}` when there is no header
 */
export function parseCookies(
  cookieHeader: string | null | undefined,
): Record<string, string> {
  return cookieHeader
    ? (cookieParser.parse(cookieHeader) as Record<string, string>)
    : {};
}
