import { NextConfig, RoutesManifest } from "config/index";
import type { MatchFunction } from "path-to-regexp";
import { compile, match, parse } from "path-to-regexp";
import type {
  Header,
  PrerenderManifest,
  RedirectDefinition,
  RewriteDefinition,
  RouteHas,
} from "types/next-types";
import type { InternalEvent, InternalResult } from "types/open-next";
import { FORWARDED_ACTION_PLACEHOLDER } from "utils/forwardedAction";
import {
  decodePathParams,
  isFilePath,
  normalizeRepeatedSlashes,
} from "utils/normalize-path";
import { emptyReadableStream, toReadableStream } from "utils/stream";

import { debug } from "../../adapters/logger";
import { handleLocaleRedirect, isLocalizedPath, localizePath } from "./i18n";
import { dynamicRouteMatcher, staticRouteMatcher } from "./routeMatcher";
import {
  constructNextUrl,
  convertFromQueryString,
  convertToQueryString,
  escapeRegex,
  getUrlParts,
  isExternal,
  removeBasePath,
  unescapeRegex,
} from "./util";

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
 * Returns the flags used to match the sources of `headers()` and `redirects()`.
 *
 * Next.js matches them case-insensitively unless `experimental.caseSensitiveRoutes` is enabled,
 * which the routes manifest records as `caseSensitive`. The manifest regular expressions have no flags.
 *
 * @returns `"i"`, or `""` when routes are case-sensitive
 */
function getCustomRouteFlags(): string {
  return RoutesManifest.caseSensitive ? "" : "i";
}

/**
 * Tests a request value against a route condition.
 *
 * Repeated query parameters are present when their array exists, but configured
 * patterns match only the final entry, including an empty final entry. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L92-L115
 *
 * @param value The scalar or repeated request value
 * @param pattern The optional configured condition pattern
 * @returns Whether the request value satisfies the condition
 * @throws {SyntaxError} When the configured pattern is invalid
 */
function matchHasValue(
  value: string | string[] | undefined,
  pattern?: string,
): boolean {
  if (!value) return false;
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
function getHostname(headers: Record<string, string>): string | undefined {
  return headers.host?.split(":", 1)[0].toLowerCase();
}

/**
 * Removes characters unsupported by path-to-regexp parameter names.
 *
 * Next.js exposes value-less conditions under a name containing only ASCII
 * letters. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L21-L36
 *
 * @param name The route-condition key
 * @returns The sanitized destination parameter name
 */
function getSafeParamName(name: string): string {
  return name.replaceAll(/[^a-zA-Z]/g, "");
}

const routeHasMatcher =
  (
    headers: Record<string, string>,
    cookies: Record<string, string>,
    query: Record<string, string | string[]>,
  ) =>
  (redirect: RouteHas): boolean => {
    switch (redirect.type) {
      case "header":
        return matchHasValue(
          headers[redirect.key.toLowerCase()],
          redirect.value,
        );
      case "cookie":
        return matchHasValue(cookies[redirect.key], redirect.value);
      case "query":
        return matchHasValue(query[redirect.key], redirect.value);
      case "host":
        return matchHasValue(getHostname(headers), redirect.value);
      default:
        return false;
    }
  };

function checkHas(
  matcher: ReturnType<typeof routeHasMatcher>,
  has?: RouteHas[],
  inverted = false,
) {
  return has
    ? has.reduce((acc, cur) => {
        if (acc === false) return false;
        return inverted ? !matcher(cur) : matcher(cur);
      }, true)
    : true;
}

const getParamsFromSource =
  (source: MatchFunction<object>) => (value: string) => {
    debug("value", value);
    const _match = source(value);
    return _match ? _match.params : {};
  };

/**
 * Creates an extractor for route-condition captures.
 *
 * Value-less conditions expose their present value under a safe parameter
 * name. Patterned repeated query parameters capture their final value, matching
 * the value used to decide the condition. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L92-L107
 *
 * @param headers The request headers
 * @param cookies The parsed request cookies
 * @param query The request query parameters
 * @returns A function that extracts named captures for one condition
 * @throws {SyntaxError} When the configured pattern is invalid
 */
const computeParamHas =
  (
    headers: Record<string, string>,
    cookies: Record<string, string>,
    query: Record<string, string | string[]>,
  ) =>
  (has: RouteHas): object => {
    if (!has.value) {
      let key: string;
      let value: string | string[] | undefined;
      switch (has.type) {
        case "header":
          key = has.key.toLowerCase();
          value = headers[key];
          break;
        case "cookie":
          key = has.key;
          value = cookies[key];
          break;
        case "query":
          key = has.key;
          value = query[key];
          break;
        case "host":
          return {};
      }
      return value ? { [getSafeParamName(key)]: value } : {};
    }
    const matcher = getCompiledRegExp(`^${has.value}$`);
    const fromSource = (value: string, implicitKey?: string) => {
      const matches = value.match(matcher);
      if (matches?.groups) return matches.groups;
      return implicitKey && matches?.[0] ? { [implicitKey]: matches[0] } : {};
    };
    switch (has.type) {
      case "header":
        return fromSource(headers[has.key.toLowerCase()] ?? "");
      case "cookie":
        return fromSource(cookies[has.key] ?? "");
      case "query":
        return fromSource(
          Array.isArray(query[has.key])
            ? ((query[has.key] as string[]).at(-1) ?? "")
            : ((query[has.key] as string) ?? ""),
        );
      case "host":
        return fromSource(getHostname(headers) ?? "", "host");
    }
  };

/**
 * Compiles parameters in a non-path value while preserving literal syntax.
 *
 * Header keys and values can contain URL schemes and characters that
 * path-to-regexp otherwise treats as patterns. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L127-L160
 *
 * @param value The configured header key or value
 * @param params The source and route-condition parameters
 * @returns The interpolated value
 * @throws {TypeError} When a referenced parameter cannot be compiled
 */
function compileNonPath(value: string, params: object): string {
  if (!value.includes(":")) return value;

  let compiledValue = value;
  for (const key of Object.keys(params)) {
    if (!compiledValue.includes(`:${key}`)) continue;

    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    compiledValue = compiledValue
      .replace(
        getCompiledRegExp(`:${escapedKey}\\*`, "g"),
        `:${key}--ESCAPED_PARAM_ASTERISKS`,
      )
      .replace(
        getCompiledRegExp(`:${escapedKey}\\?`, "g"),
        `:${key}--ESCAPED_PARAM_QUESTION`,
      )
      .replace(
        getCompiledRegExp(`:${escapedKey}\\+`, "g"),
        `:${key}--ESCAPED_PARAM_PLUS`,
      )
      .replace(
        getCompiledRegExp(`:${escapedKey}(?!\\w)`, "g"),
        `--ESCAPED_PARAM_COLON${key}`,
      );
  }
  compiledValue = compiledValue
    .replace(/(:|\*|\?|\+|\(|\)|\{|\})/g, "\\$1")
    .replaceAll("--ESCAPED_PARAM_PLUS", "+")
    .replaceAll("--ESCAPED_PARAM_COLON", ":")
    .replaceAll("--ESCAPED_PARAM_QUESTION", "?")
    .replaceAll("--ESCAPED_PARAM_ASTERISKS", "*");

  return compile(`/${compiledValue}`, { validate: false })(params).slice(1);
}

/**
 * Compiles each destination query value independently.
 *
 * Independent compilation gives repeat parameters the same slash separator as
 * Next.js while preserving configured query keys and delimiters.
 *
 * @param queryString The destination query string without a leading question mark
 * @param params The source and route-condition parameters
 * @returns The interpolated destination query string
 * @throws {TypeError} When a referenced parameter cannot be compiled
 */
function compileQueryString(queryString: string, params: object): string {
  return queryString
    .split("&")
    .map((part) => {
      const separator = part.indexOf("=");
      if (separator === -1) return part;

      const key = part.slice(0, separator + 1);
      return `${key}${compileNonPath(part.slice(separator + 1), params)}`;
    })
    .join("&");
}

/**
 * Resolves configured response headers for a request.
 *
 * Source parameters are merged with successful condition parameters before
 * interpolation, with condition parameters taking precedence. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/server/lib/router-utils/resolve-routes.ts#L400-L414
 *
 * Header names are lowercased. As Next.js applies them with the case-insensitive `res.setHeader()`, the last matching
 * route wins when several set the same header, whatever its case.
 * `Set-Cookie` is the exception: as in Next.js, each one is kept, in order.
 * See https://github.com/vercel/next.js/blob/975316f/packages/next/src/server/lib/router-utils/resolve-routes.ts#L900-L907
 *
 * @param event The request used to match configured headers
 * @param configHeaders The configured header routes
 * @returns The response headers produced by every matching route, keyed by lowercase name
 * @throws {SyntaxError} When a configured route pattern is invalid
 */
export function getNextConfigHeaders(
  event: InternalEvent,
  configHeaders?: Header[] | undefined,
): Record<string, string | string[] | undefined> {
  if (!configHeaders) {
    return {};
  }

  const matcher = routeHasMatcher(event.headers, event.cookies, event.query);
  const computeHas = computeParamHas(event.headers, event.cookies, event.query);

  const requestHeaders: Record<string, string | string[]> = {};
  const setHeader = (name: string, value: string) => {
    const key = name.toLowerCase();
    const current = requestHeaders[key];
    requestHeaders[key] =
      key === "set-cookie"
        ? [...(Array.isArray(current) ? current : []), value]
        : value;
  };
  const localizedRawPath = localizePath(event);

  for (const {
    headers,
    has,
    missing,
    regex,
    source,
    locale,
  } of configHeaders) {
    const path = locale === false ? event.rawPath : localizedRawPath;
    if (
      getCompiledRegExp(regex, getCustomRouteFlags()).test(path) &&
      checkHas(matcher, has) &&
      checkHas(matcher, missing, true)
    ) {
      const fromSource = match(source);
      const _match = fromSource(path);
      const params = {
        ...(_match ? _match.params : {}),
        ...has?.reduce((acc, cur) => {
          return Object.assign(acc, computeHas(cur));
        }, {}),
      };
      const hasParams = Object.keys(params).length > 0;
      headers.forEach((h) => {
        try {
          const key = hasParams ? compileNonPath(h.key, params) : h.key;
          const value = hasParams ? compileNonPath(h.value, params) : h.value;
          setHeader(key, value);
        } catch {
          debug(`Error matching header ${h.key} with value ${h.value}`);
          setHeader(h.key, h.value);
        }
      });
    }
  }
  return requestHeaders;
}

/**
 * Applies the first matching rewrite to an internal request.
 *
 * Use `handleAllRewrites` for the phases where Next.js keeps evaluating
 * rewrites after a match.
 *
 * Only successful `has` predicates supply destination parameters. Nonmatching
 * `missing` predicates must not manufacture captures from absent values. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L113-L125
 *
 * Destination queries use non-path compilation so repeated parameters retain
 * their separators. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L292-L302
 *
 * With i18n, the locale is removed from a rewrite to a local API route (i.e.
 * `/<basePath>/<locale>/api/...`), as API routes are not localized.
 *
 * Rewrites are matched case-sensitively, like the middleware matcher that runs before them.
 *
 * @param event The request to rewrite
 * @param rewrites The configured rewrites or redirects to evaluate
 * @param appendParamsToQuery Whether unused match parameters are added to the query
 * @param flags The flags used to match the sources (`getCustomRouteFlags()` for redirects)
 * @returns The rewritten request and matched rewrite metadata
 * @throws {TypeError} When a matched destination cannot be compiled
 */
export function handleRewrites<T extends RewriteDefinition>(
  event: InternalEvent,
  rewrites: T[],
  appendParamsToQuery = true,
  flags = "",
) {
  const { rawPath, headers, query, cookies, url } = event;
  const localizedRawPath = localizePath(event);
  const matcher = routeHasMatcher(headers, cookies, query);
  const computeHas = computeParamHas(headers, cookies, query);
  const rewrite = rewrites.find((route) => {
    const path = route.locale === false ? rawPath : localizedRawPath;
    return (
      getCompiledRegExp(route.regex, flags).test(path) &&
      checkHas(matcher, route.has) &&
      checkHas(matcher, route.missing, true)
    );
  });
  let finalQuery = query;

  let rewrittenUrl = url;
  const isExternalRewrite = isExternal(rewrite?.destination);
  debug("isExternalRewrite", isExternalRewrite);
  if (rewrite) {
    const { pathname, protocol, hostname, queryString, hash } = getUrlParts(
      rewrite.destination,
      isExternalRewrite,
    );
    // We need to use a localized path if the rewrite is not locale specific
    const pathToUse = rewrite.locale === false ? rawPath : localizedRawPath;

    debug("urlParts", { pathname, protocol, hostname, queryString, hash });
    // Values were validated while matching; Next.js does not revalidate them
    // as single path segments. https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L254-L268
    const compileOptions = { validate: false };
    const toDestinationPath = compile(
      escapeRegex(pathname, { isPath: true }),
      compileOptions,
    );
    // A literal numeric port is URL syntax, not a path-to-regexp parameter.
    const toDestinationHost = compile(
      escapeRegex(hostname).replace(/:(\d+)$/, "\\:$1"),
      { ...compileOptions, encode: encodeURIComponent },
    );
    const params = {
      // params for the source
      ...getParamsFromSource(
        match(escapeRegex(rewrite.source, { isPath: true })),
      )(pathToUse),
      // params for the has
      ...rewrite.has?.reduce((acc, cur) => {
        return Object.assign(acc, computeHas(cur));
      }, {}),
    };
    const isUsingParams = Object.keys(params).length > 0;
    const queryParams = Object.fromEntries(
      Object.entries(params).filter(([key]) => key !== "nextInternalLocale"),
    ) as Record<string, string | string[]>;
    // Next.js appends match parameters only when none are consumed by the
    // destination path or hostname. See
    // https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/shared/lib/router/utils/prepare-destination.ts#L286-L302
    const destinationParams = [
      ...parse(escapeRegex(`${pathname}${hash}`, { isPath: true })),
      ...(hostname
        ? parse(escapeRegex(hostname).replace(/:(\d+)$/, "\\:$1"))
        : []),
    ].flatMap((token) =>
      typeof token === "string" ? [] : [String(token.name)],
    );
    let rewrittenQuery = queryString;
    let rewrittenHost = hostname;
    let rewrittenHash = hash;
    let rewrittenPath = unescapeRegex(toDestinationPath(params));
    if (pathname.startsWith("/") && !rewrittenPath.startsWith("/")) {
      rewrittenPath = `/${rewrittenPath}`;
    }
    if (isUsingParams) {
      rewrittenHost = unescapeRegex(toDestinationHost(params));
      rewrittenQuery = compileQueryString(queryString, params);
      rewrittenHash = compileNonPath(hash, params);
    }

    // Strip the locale from a rewrite to a local API route (`/<basePath>/<locale>/api/...`)
    if (NextConfig.i18n && !isExternalRewrite) {
      const basePath = NextConfig.basePath ?? "";
      const pathPrefix =
        basePath && rewrittenPath.startsWith(`${basePath}/`) ? basePath : "";
      const pathname = rewrittenPath.slice(pathPrefix.length);
      const localeEnd = pathname.indexOf("/", 1);
      if (
        localeEnd !== -1 &&
        pathname.startsWith("/api/", localeEnd) &&
        isLocalizedPath(pathname)
      ) {
        rewrittenPath = `${pathPrefix}${pathname.slice(localeEnd)}`;
      }
    }

    rewrittenUrl = isExternalRewrite
      ? `${protocol}//${rewrittenHost}${rewrittenPath}`
      : new URL(rewrittenPath, event.url).href;

    // We merge query params from the source and the destination
    const destinationQuery = convertFromQueryString(rewrittenQuery);
    finalQuery = {
      ...query,
      ...(!appendParamsToQuery ||
      Object.keys(queryParams).some((key) => destinationParams.includes(key))
        ? {}
        : queryParams),
      ...destinationQuery,
    };
    rewrittenUrl += convertToQueryString(finalQuery);
    rewrittenUrl += rewrittenHash;
    debug("rewrittenUrl", { rewrittenUrl, finalQuery, isUsingParams });
  }

  return {
    internalEvent: {
      ...event,
      query: finalQuery,
      rawPath: new URL(rewrittenUrl).pathname,
      url: rewrittenUrl,
    },
    __rewrite: rewrite,
    isExternalRewrite,
  };
}

/**
 * Applies every matching rewrite, in order.
 *
 * Next.js keeps evaluating the rewrites of a phase after a match, each one
 * against the URL produced by the previous match. An external rewrite ends the
 * evaluation. `afterFiles` and `fallback` rewrites also stop as soon as the
 * rewritten path resolves to something that can be served, which the caller
 * signals with `shouldStop`. See
 * https://github.com/vercel/next.js/blob/ae745ba/packages/next/src/server/lib/router-utils/resolve-routes.ts#L863-L946
 *
 * @param event The request to rewrite
 * @param rewrites The configured rewrites for the phase
 * @param shouldStop Called with the rewritten request after each match, return true to end the phase
 * @returns The rewritten request and the last matched rewrite metadata
 * @throws {TypeError} When a matched destination cannot be compiled
 */
export async function handleAllRewrites<T extends RewriteDefinition>(
  event: InternalEvent,
  rewrites: T[],
  shouldStop?: (event: InternalEvent) => Promise<boolean> | boolean,
): Promise<ReturnType<typeof handleRewrites<T>>> {
  let result: ReturnType<typeof handleRewrites<T>> = {
    internalEvent: event,
    __rewrite: undefined,
    isExternalRewrite: false,
  };
  for (const rewrite of rewrites) {
    const rewriteResult = handleRewrites(result.internalEvent, [rewrite]);
    if (!rewriteResult.__rewrite) continue;
    result = rewriteResult;
    if (result.isExternalRewrite) break;
    if (shouldStop && (await shouldStop(result.internalEvent))) break;
  }
  return result;
}

// Normalizes repeated slashes in the path e.g. hello//world -> hello/world
// or backslashes to forward slashes. This prevents requests such as //domain
// from invoking the middleware with `request.url === "domain"`.
// See: https://github.com/vercel/next.js/blob/3ecf087f10fdfba4426daa02b459387bc9c3c54f/packages/next/src/server/base-server.ts#L1016-L1020
function handleRepeatedSlashRedirect(
  event: InternalEvent,
): false | InternalResult {
  // Redirect `https://example.com//foo` to `https://example.com/foo`.
  if (event.rawPath.match(/(\\|\/\/)/)) {
    return {
      type: event.type,
      statusCode: 308,
      headers: {
        Location: normalizeRepeatedSlashes(new URL(event.url)),
      },
      body: emptyReadableStream(),
      isBase64Encoded: false,
    };
  }

  return false;
}

/**
 * Returns the internal trailing slash redirect for the request, if any.
 *
 * Mirrors the internal redirects that Next.js generates from `trailingSlash`. They apply to every
 * path, including API routes, and run before the middleware so that it always sees the canonical
 * pathname.
 *
 * With `trailingSlash`, a `/` is added unless the last segment looks like a file (see `isFilePath`), and the
 * trailing `/` of a path whose last segment looks like a file is removed (`/docs/v1.2/` to `/docs/v1.2`).
 * Without `trailingSlash`, the trailing `/` is removed.
 *
 * Data requests (`/_next/data/<buildId>/*.json`) are converted by `fixDataPage` to the path of their page, which is
 * canonical except for `<page>/.json` without `trailingSlash` and `<file>/.json` with it. Those are redirected to
 * the page, without the internal `__nextDataReq` query parameter, so that the middleware only sees canonical paths.
 * See https://github.com/vercel/next.js/blob/324b297/packages/next/src/lib/load-custom-routes.ts#L791-L849
 *
 * @param event The incoming request
 * @returns The 308 redirect, or `false` when the path is already canonical
 */
function handleTrailingSlashRedirect(
  event: InternalEvent,
): false | InternalResult {
  // When rawPath is `//domain`, `url.host` would be `domain`.
  // https://github.com/opennextjs/opennextjs-aws/issues/355
  const url = new URL(event.rawPath, "http://localhost");

  if (
    // Someone is trying to redirect to a different origin, let's not do that
    url.host !== "localhost" ||
    NextConfig.skipTrailingSlashRedirect
  ) {
    return false;
  }

  const emptyBody = emptyReadableStream();

  if (
    NextConfig.trailingSlash &&
    !event.rawPath.endsWith("/") &&
    !isFilePath(event.rawPath)
  ) {
    const headersLocation = event.url.split("?");
    return {
      type: event.type,
      statusCode: 308,
      headers: {
        Location: `${headersLocation[0]}/${
          headersLocation[1] ? `?${headersLocation[1]}` : ""
        }`,
      },
      body: emptyBody,
      isBase64Encoded: false,
    };
    // eslint-disable-next-line sonarjs/elseif-without-else
  }
  if (
    event.rawPath.endsWith("/") &&
    event.rawPath !== "/" &&
    (!NextConfig.trailingSlash || isFilePath(event.rawPath.slice(0, -1)))
  ) {
    const queryIndex = event.url.indexOf("?");
    const pathname =
      queryIndex === -1 ? event.url : event.url.slice(0, queryIndex);
    const search = queryIndex === -1 ? "" : event.url.slice(queryIndex + 1);
    // A data request (e.g. `/_next/data/<buildId>/page/.json`, or `<file>/.json` with `trailingSlash`) is
    // redirected to the page.
    // `__nextDataReq` is added by `fixDataPage`, Next.js does not keep it in the location.
    let query = search;
    if (event.headers["x-nextjs-data"] === "1") {
      query = query
        .split("&")
        .filter((param) => param !== "__nextDataReq=1")
        .join("&");
    }
    return {
      type: event.type,
      statusCode: 308,
      headers: {
        Location: `${pathname.replace(/\/$/, "")}${query ? `?${query}` : ""}`,
      },
      body: emptyBody,
      isBase64Encoded: false,
    };
  }
  return false;
}

export function handleRedirects(
  event: InternalEvent,
  redirects: RedirectDefinition[],
): InternalResult | undefined {
  const repeatedSlashRedirect = handleRepeatedSlashRedirect(event);
  if (repeatedSlashRedirect) return repeatedSlashRedirect;

  const trailingSlashRedirect = handleTrailingSlashRedirect(event);
  if (trailingSlashRedirect) return trailingSlashRedirect;

  const localeRedirect = handleLocaleRedirect(event);
  if (localeRedirect) return localeRedirect;

  const { internalEvent, __rewrite } = handleRewrites(
    event,
    redirects.filter((r) => !r.internal),
    false,
    getCustomRouteFlags(),
  );
  if (__rewrite && !__rewrite.internal) {
    return {
      type: event.type,
      statusCode: __rewrite.statusCode ?? 308,
      headers: {
        Location: internalEvent.url,
      },
      body: emptyReadableStream(),
      isBase64Encoded: false,
    };
  }
}

/**
 * Converts a Pages Router data request to a request for its page.
 *
 * A data request is `<basePath>/_next/data/<buildId>/<page>.json`. Its page path becomes the `rawPath` and the
 * `url` pathname (the origin is kept), and it is flagged with `__nextDataReq` and the `x-nextjs-data` header.
 *
 * As in Next.js, the page path is the pathname of the page request, so that the middleware sees the same pathname
 * for the page and its data:
 * - `/index` is `/`, or `<basePath>` with a basePath. Unlike Next.js (`denormalizePagePath`), `/index/foo` is kept
 *   as is, which the middleware and the routing both see.
 * - With `trailingSlash`, a `/` is appended unless the last segment looks like a file (`/docs/v1.2`), as for the
 *   page. `<file>/.json` keeps its `/` and is redirected to the page by `handleRedirects`.
 * See https://github.com/vercel/next.js/blob/v15.5.9/packages/next/src/server/lib/router-utils/resolve-routes.ts#L399-L441
 *
 * @param internalEvent The incoming request
 * @param buildId The buildId of the app
 * @returns A 404 for a path under `/_next/data/` or `<basePath>/_next/data/` that is not for this build, or whose
 *   page path is under `/_next/` or `/<locale>/_next/`; the request for the page for a data request; the unchanged
 *   request otherwise
 * @throws {TypeError} When the URL of a data request is invalid
 */
export function fixDataPage(
  internalEvent: InternalEvent,
  buildId: string,
): InternalEvent | InternalResult {
  const { rawPath, query } = internalEvent;
  const basePath = NextConfig.basePath ?? "";
  const dataPrefix = `${basePath}/_next/data/`;
  if (!rawPath.startsWith("/_next/data/") && !rawPath.startsWith(dataPrefix)) {
    return internalEvent;
  }
  // The trailing `/` ensures the buildId is a full path segment
  const dataPattern = `${dataPrefix}${buildId}/`;
  // Keep the leading `/` of the page path
  const pagePath = rawPath.slice(dataPattern.length - 1);
  const pagePathWithoutLocale = isLocalizedPath(pagePath)
    ? pagePath.replace(/^\/[^/]+/, "")
    : pagePath;
  // Return 404 for paths under `/_next/data/` that are not data requests for this build.
  // No page is served under `/_next/`, with or without a locale: a nested data request
  // (`/_next/data/<buildId>/[<locale>/]_next/data/...`) would otherwise reach the middleware with a pathname that
  // `NextURL` does not unwrap (it ends with `/`, or it starts with a locale), while Next.js unwraps it.
  if (
    !rawPath.startsWith(dataPattern) ||
    /^\/_next\//i.test(pagePathWithoutLocale)
  ) {
    return {
      type: internalEvent.type,
      statusCode: 404,
      body: toReadableStream("{}"),
      headers: {
        "Content-Type": "application/json",
      },
      isBase64Encoded: false,
    };
  }

  if (pagePath.endsWith(".json")) {
    const page = pagePath.slice(0, -".json".length);
    let newPath = page === "/index" ? basePath || "/" : `${basePath}${page}`;
    if (
      NextConfig.trailingSlash &&
      !newPath.endsWith("/") &&
      !isFilePath(newPath)
    ) {
      newPath += "/";
    }
    query.__nextDataReq = "1";

    return {
      ...internalEvent,
      rawPath: newPath,
      query,
      headers: {
        ...internalEvent.headers,
        "x-nextjs-data": "1",
      },
      // Concatenate with the origin rather than resolving `newPath` as a relative URL
      // so that the path can never change the origin (e.g. `//evil.com/x`)
      url: new URL(
        `${new URL(internalEvent.url).origin}${newPath}${convertToQueryString(query)}`,
      ).href,
    };
  }
  return internalEvent;
}

/**
 * Returns whether a request is a Server Action forwarded by Next.js.
 *
 * A forwarded Server Action is a `POST` with the action id in the `next-action` header and a
 * non-empty `x-action-forwarded` header (which causes Next.js to skip rendering the page). Each
 * dynamic segment of its path is the placeholder (see `patchForwardedActionPath`): a client can not
 * choose the value of the params.
 *
 * @param event The request
 * @param path The path, without the basePath
 * @param routeRegex The regex of the route serving the path
 * @returns Whether the request is a forwarded Server Action
 */
function isForwardedServerAction(
  { method, headers }: InternalEvent,
  path: string,
  routeRegex: string,
): boolean {
  if (
    method !== "POST" ||
    headers["next-action"] === undefined ||
    !headers["x-action-forwarded"]
  ) {
    return false;
  }
  const params = getCompiledRegExp(routeRegex).exec(path)?.slice(1);
  // A catch-all param holds several segments; forwarded paths always fill optional catch-alls too
  return (
    params?.every((param) =>
      param
        ?.split("/")
        .every((segment) => segment === FORWARDED_ACTION_PLACEHOLDER),
    ) ?? false
  );
}

/**
 * Rewrites the event to `/404` for paths that `fallback: false` routes do not pregenerate.
 *
 * A path is pregenerated when its decoded form is a key of the prerender manifest routes.
 * The rewrite only applies when no other static or dynamic route can serve the path.
 *
 * With i18n, the path may start with a locale (e.g. a localized rewrite destination), the default
 * locale is assumed otherwise. The `fallback: false` route regexes and the App Router keys have no
 * locale while the Pages Router keys do.
 *
 * A Server Action forwarded to an App Router page is not rewritten: Next.js runs it on a path
 * that is not pregenerated (see `isForwardedServerAction`).
 *
 * @param internalEvent The incoming event
 * @param prerenderManifest The prerender manifest
 * @returns The (possibly rewritten) event and whether the path is pregenerated
 */
export function handleFallbackFalse(
  internalEvent: InternalEvent,
  prerenderManifest?: PrerenderManifest,
): { event: InternalEvent; isISR: boolean } {
  // The prerender manifest has no basePath, the route matchers expect it
  const basePath = NextConfig.basePath ?? "";
  const path = removeBasePath(internalEvent.rawPath);
  if (basePath && path === internalEvent.rawPath) {
    return {
      event: internalEvent,
      isISR: false,
    };
  }
  const { dynamicRoutes = {}, routes = {} } = prerenderManifest ?? {};
  const prerenderedFallbackRoutes = Object.entries(dynamicRoutes).filter(
    ([, { fallback }]) => fallback === false,
  );
  const locales = NextConfig.i18n?.locales;
  const routesAlreadyHaveLocale =
    locales?.includes(path.split("/")[1]) ||
    // If we don't use locales, we don't need to add the default locale
    locales === undefined;
  let localizedPath = routesAlreadyHaveLocale
    ? path
    : `/${NextConfig.i18n?.defaultLocale}${path}`;
  // Strip a non-root trailing slash before matching prerendered manifest keys
  // (which never include one), regardless of `trailingSlash` (e.g. for
  // `skipTrailingSlashRedirect` or rewrite destinations ending with `/`).
  if (localizedPath !== "/" && localizedPath.endsWith("/")) {
    localizedPath = localizedPath.slice(0, -1);
  }
  // With i18n, `localizedPath` always starts with a locale
  const unlocalizedPath = locales
    ? localizedPath.replace(/^\/[^/]+/, "") || "/"
    : localizedPath;
  const routeFallback = prerenderedFallbackRoutes.some(([, { routeRegex }]) =>
    getCompiledRegExp(routeRegex).test(unlocalizedPath),
  );
  const matchedStaticRoute = staticRouteMatcher(`${basePath}${localizedPath}`);
  const prerenderedFallbackRoutesName = prerenderedFallbackRoutes.map(
    ([name]) => name,
  );
  const matchedRoutes = dynamicRouteMatcher(`${basePath}${localizedPath}`);
  const matchedDynamicRoute = matchedRoutes.filter(
    ({ route }) => !prerenderedFallbackRoutesName.includes(route),
  );
  // The first match serves the path, the routes are in routing order
  const [routedTo] = matchedRoutes;
  const isForwardedAction =
    routedTo?.type === "app" &&
    prerenderedFallbackRoutesName.includes(routedTo.route) &&
    isForwardedServerAction(
      internalEvent,
      path,
      dynamicRoutes[routedTo.route].routeRegex,
    );

  let isPregenerated = false;
  try {
    // The prerender manifest keys routes by their decoded path while rawPath is percent-encoded.
    const key = routedTo?.type === "app" ? unlocalizedPath : localizedPath;
    isPregenerated = Object.hasOwn(routes, decodePathParams(key));
  } catch {
    // A malformed escape sequence cannot name a prerendered route.
  }
  if (
    routeFallback &&
    !isPregenerated &&
    matchedStaticRoute.length === 0 &&
    matchedDynamicRoute.length === 0 &&
    !isForwardedAction
  ) {
    return {
      event: {
        ...internalEvent,
        rawPath: "/404",
        url: constructNextUrl(internalEvent.url, "/404"),
        headers: {
          ...internalEvent.headers,
          "x-invoke-status": "404",
        },
      },
      isISR: false,
    };
  }

  return {
    event: internalEvent,
    isISR: !isForwardedAction && (routeFallback || isPregenerated),
  };
}
