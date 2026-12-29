import type { RouteHas } from "types/next-types";

const compiledRegExps = new Map<string, RegExp>();

/**
 * Returns the compiled regular expression for a configured pattern.
 *
 * Patterns come from the Next.js config and manifests, so each one is compiled
 * on first use and reused by later requests. `lastIndex` is reset on every call
 * so a shared global or sticky expression always starts from the beginning.
 *
 * @param pattern The regular expression source
 * @param flags The optional regular expression flags
 * @returns The compiled regular expression
 * @throws {SyntaxError} When the pattern is invalid
 */
export function getCompiledRegExp(pattern: string, flags = ""): RegExp {
  const key = `/${pattern}/${flags}`;
  let regExp = compiledRegExps.get(key);
  if (!regExp) {
    regExp = new RegExp(pattern, flags);
    compiledRegExps.set(key, regExp);
  }
  regExp.lastIndex = 0;

  return regExp;
}

/**
 * How `routeHasMatcher` evaluates a condition on a query key repeated in the request (`?a=1&a=2`).
 *
 * - `"last-value"`: only the final value is tested (used by `next.config` headers, redirects and rewrites).
 * - `"every-value"`: `has` matches when any value matches, and `missing` treats the key as present only when
 *   every value matches (used by middleware/proxy matchers so a duplicate query param cannot bypass a guard).
 *   See https://github.com/vercel/next.js/blob/v16.5.2/packages/next/src/shared/lib/router/utils/prepare-destination.ts
 */
export type RepeatedValueMode = "last-value" | "every-value";

/**
 * Tests a request value against a route condition.
 *
 * With `"last-value"`, repeated query parameters are present when their array exists,
 * and configured patterns match only the final entry, including an empty final entry. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L92-L115
 *
 * With `"every-value"`, each value of a repeated query key must be non-empty and match
 * the configured pattern: `has` needs one matching value, while `missing` treats the
 * condition as present only when every value matches.
 *
 * @param value The scalar or repeated request value
 * @param pattern The optional configured condition pattern
 * @param repeatedValues How repeated query values are evaluated
 * @param isMissing Whether the condition is evaluated as part of `missing`
 * @returns Whether the request value satisfies the condition
 * @throws {SyntaxError} When the configured pattern is invalid
 */
function matchHasValue(
  value: string | string[] | undefined,
  pattern?: string,
  repeatedValues: RepeatedValueMode = "last-value",
  isMissing = false,
): boolean {
  if (!value) return false;
  if (Array.isArray(value) && repeatedValues === "every-value") {
    if (value.length === 0) return false;
    const compiled = pattern ? getCompiledRegExp(`^${pattern}$`) : undefined;
    const passes = (v: string) =>
      v !== "" && (compiled === undefined || compiled.test(v));
    return isMissing ? value.every(passes) : value.some(passes);
  }
  if (!pattern) return true;

  const candidate = Array.isArray(value) ? value.at(-1) : value;
  return (
    candidate !== undefined && getCompiledRegExp(`^${pattern}$`).test(candidate)
  );
}

/**
 * Normalizes the request host for route-condition matching and captures.
 *
 * Next.js removes the port and lowercases the hostname before applying host
 * patterns. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L82-L88
 *
 * @param headers The request headers
 * @returns The normalized hostname, or undefined when no host is present
 */
export function getHostname(
  headers: Record<string, string>,
): string | undefined {
  return headers.host?.split(":", 1)[0].toLowerCase();
}

export function routeHasMatcher(
  headers: Record<string, string>,
  cookies: Record<string, string>,
  query: Record<string, string | string[]>,
  repeatedValues: RepeatedValueMode = "last-value",
) {
  return (condition: RouteHas, isMissing = false): boolean => {
    switch (condition.type) {
      case "header":
        return matchHasValue(
          headers[condition.key.toLowerCase()],
          condition.value,
        );
      case "cookie":
        return matchHasValue(cookies[condition.key], condition.value);
      case "query":
        return matchHasValue(
          query[condition.key],
          condition.value,
          repeatedValues,
          isMissing,
        );
      case "host":
        return matchHasValue(getHostname(headers), condition.value);
      default:
        return false;
    }
  };
}

export function checkHas(
  matcher: ReturnType<typeof routeHasMatcher>,
  has?: RouteHas[],
  inverted = false,
): boolean {
  return has
    ? has.every((cur) => (inverted ? !matcher(cur, true) : matcher(cur, false)))
    : true;
}
