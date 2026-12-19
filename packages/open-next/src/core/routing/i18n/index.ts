import { NextConfig } from "config/index.js";
import type { DomainLocale, i18nConfig } from "types/next-types";
import type { InternalEvent, InternalResult } from "types/open-next";

import { emptyReadableStream } from "utils/stream.js";
import { debug } from "../../../adapters/logger.js";
import {
  constructNextUrl,
  convertToQueryString,
  removeBasePath,
} from "../util.js";
import { acceptLanguage } from "./accept-header";

type LocaleSource = "preferred" | "default";

/**
 * Returns the configured locale matching a value, case-insensitively as in Next.js.
 *
 * @param value The value to match
 * @returns The configured locale, `undefined` when the value is missing or not a configured locale
 */
function findLocale(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const lowercasedValue = value.toLowerCase();
  return NextConfig.i18n?.locales.find(
    (locale) => locale.toLowerCase() === lowercasedValue,
  );
}

/**
 * Returns the configured locale matching the first segment, case-insensitively as in Next.js.
 *
 * @param path The path to check, without the basePath
 * @returns The configured locale, `undefined` when the path does not start with a locale
 */
function findPathLocale(path: string): string | undefined {
  return findLocale(path.split("/", 2)[1]);
}

/**
 * Checks the first segment against the configured locales, case-insensitively as in Next.js.
 *
 * @param path The path to check, without the basePath
 * @returns Whether the path starts with a locale
 */
export function isLocalizedPath(path: string): boolean {
  return findPathLocale(path) !== undefined;
}

/**
 * Returns the configured locale preferred by the `Accept-Language` header.
 *
 * A malformed header is ignored, as in Next.js, instead of failing the request.
 * See https://github.com/vercel/next.js/blob/canary/packages/next/src/shared/lib/i18n/get-locale-redirect.ts
 *
 * @param internalEvent The request supplying the `Accept-Language` header
 * @param i18n The locale configuration
 * @returns The preferred locale, `undefined` when none matches or the header is malformed
 */
function getAcceptPreferredLocale(
  internalEvent: InternalEvent,
  i18n: i18nConfig,
): string | undefined {
  try {
    return acceptLanguage(
      internalEvent.headers["accept-language"],
      i18n.locales,
    );
  } catch {
    return undefined;
  }
}

/**
 * Returns the lowercase hostname without its port, as Next.js `getHostname` does.
 *
 * @param host The host, optionally with a port
 * @returns The lowercase hostname
 */
function normalizeDomainHost(host: string): string {
  return host.split(":", 1)[0].toLowerCase();
}

/**
 * Finds a locale domain by hostname (ignoring case and port) or locale.
 *
 * Inspired by https://github.com/vercel/next.js/blob/6d93d65/packages/next/src/shared/lib/i18n/detect-domain-locale.ts#L3-L25
 *
 * @param arg an object containing the hostname and detectedLocale
 * @returns The `DomainLocale` object if a domain is detected, `undefined` otherwise
 */
export function detectDomainLocale({
  hostname,
  detectedLocale,
}: {
  hostname?: string;
  detectedLocale?: string;
}): DomainLocale | undefined {
  const i18n = NextConfig.i18n;
  const domains = i18n?.domains;
  if (!domains) {
    return;
  }
  const lowercasedLocale = detectedLocale?.toLowerCase();
  const requestHostname = hostname && normalizeDomainHost(hostname);
  for (const domain of domains) {
    if (
      requestHostname === normalizeDomainHost(domain.domain) ||
      lowercasedLocale === domain.defaultLocale.toLowerCase() ||
      domain.locales?.some(
        (locale) => lowercasedLocale === locale.toLowerCase(),
      )
    ) {
      return domain;
    }
  }
}

/**
 * Selects the locale for a request without an explicit locale.
 *
 * @param internalEvent The request supplying the host and visitor preferences
 * @param i18n The locale configuration
 * @param localeSource `"default"` uses the domain default or `i18n.defaultLocale` for routing.
 *   `"preferred"` also checks the cookie, then `Accept-Language`, before falling back
 *   to `i18n.defaultLocale` when locale detection is enabled.
 * @returns The selected locale
 */
export function detectLocale(
  internalEvent: InternalEvent,
  i18n: i18nConfig,
  localeSource: LocaleSource,
): string {
  const domainLocale = detectDomainLocale({
    hostname: internalEvent.headers.host,
  });
  if (localeSource === "default" || i18n.localeDetection === false) {
    return domainLocale?.defaultLocale ?? i18n.defaultLocale;
  }

  const cookiesLocale = findLocale(internalEvent.cookies.NEXT_LOCALE);
  const preferredLocale = getAcceptPreferredLocale(internalEvent, i18n);
  debug({
    cookiesLocale,
    preferredLocale,
    defaultLocale: i18n.defaultLocale,
    domainLocale,
  });

  return (
    domainLocale?.defaultLocale ??
    cookiesLocale ??
    preferredLocale ??
    i18n.defaultLocale
  );
}

/**
 * Localizes the routing path after any basePath, as Next.js matchers expect.
 *
 * @param internalEvent The request to localize
 * @returns The localized path, unchanged when i18n is not configured or the path is already localized
 */
export function localizePath(internalEvent: InternalEvent): string {
  const { rawPath } = internalEvent;
  if (!NextConfig.i18n) return rawPath;
  const basePath = NextConfig.basePath;
  const prefix =
    basePath && (rawPath === basePath || rawPath.startsWith(`${basePath}/`))
      ? basePath
      : "";
  // Keep the empty suffix distinct from "/": /docs and /docs/ match differently.
  return prefix + localizePathname(internalEvent, rawPath.slice(prefix.length));
}

/**
 * Returns the locale of a routed request, used as the `locale` request meta.
 *
 * As in Next.js, this is the locale of the path after rewrites, then of the requested path, then the default locale.
 * The visitor preferences are ignored.
 * See https://github.com/vercel/next.js/blob/v16.5.0/packages/next/src/server/lib/router-utils/resolve-routes.ts#L248-L252
 * (updated by rewrites at L805 and L975).
 *
 * @param internalEvent The request, supplying the requested path and the host for the domain default locale
 * @param rawPath The path after rewrites
 * @returns The locale, `undefined` when i18n is not configured
 */
export function getRequestLocale(
  internalEvent: InternalEvent,
  rawPath: string,
): string | undefined {
  const i18n = NextConfig.i18n;
  if (!i18n) return undefined;
  return (
    findPathLocale(removeBasePath(rawPath)) ??
    findPathLocale(removeBasePath(internalEvent.rawPath)) ??
    detectLocale(internalEvent, i18n, "default")
  );
}

/**
 * Prepends the default locale to a basePath-free pathname unless it already has a locale.
 *
 * As in Next.js, the locale preferred by the visitor is ignored: it is only used to redirect `/`.
 * See https://github.com/vercel/next.js/blob/v16.5.0/packages/next/src/server/lib/router-utils/resolve-routes.ts#L254-L268
 *
 * @param internalEvent The request supplying the host for the domain default locale
 * @param pathname The pathname, without the basePath
 * @returns The localized pathname, unchanged when i18n is not configured or the pathname is already localized
 */
export function localizePathname(
  internalEvent: InternalEvent,
  pathname: string,
): string {
  const i18n = NextConfig.i18n;
  if (!i18n || isLocalizedPath(pathname)) {
    return pathname;
  }

  return `/${detectLocale(internalEvent, i18n, "default")}${pathname}`;
}

/**
 * Redirects a request for `/`, or for the basePath, to the locale preferred by the visitor.
 *
 * The preferred locale comes from the domain, the `NEXT_LOCALE` cookie or the `Accept-Language` header,
 * a malformed header being ignored. Domain locale redirects rely on the host to be present and correct.
 *
 * @param internalEvent The request to redirect
 * @returns `false` if no redirect is needed, `InternalResult` if a redirect is needed
 */
export function handleLocaleRedirect(
  internalEvent: InternalEvent,
): false | InternalResult {
  const i18n = NextConfig.i18n;
  if (
    !i18n ||
    i18n.localeDetection === false ||
    removeBasePath(internalEvent.rawPath) !== "/"
  ) {
    return false;
  }
  const preferredLocale = getAcceptPreferredLocale(internalEvent, i18n);

  const detectedLocale = detectLocale(internalEvent, i18n, "preferred");

  const domainLocale = detectDomainLocale({
    hostname: internalEvent.headers.host,
  });
  const preferredDomain = detectDomainLocale({
    detectedLocale: preferredLocale,
  });

  if (domainLocale && preferredDomain) {
    const isPDomain = preferredDomain.domain === domainLocale.domain;
    const isPLocale = preferredDomain.defaultLocale === preferredLocale;
    if (!isPDomain || !isPLocale) {
      const scheme = `http${preferredDomain.http ? "" : "s"}`;
      const rlocale = isPLocale ? "" : preferredLocale;
      return {
        type: "core",
        statusCode: 307,
        headers: {
          Location: `${scheme}://${preferredDomain.domain}/${rlocale}`,
        },
        body: emptyReadableStream(),
        isBase64Encoded: false,
      };
    }
  }

  const defaultLocale = domainLocale?.defaultLocale ?? i18n.defaultLocale;

  if (detectedLocale.toLowerCase() !== defaultLocale.toLowerCase()) {
    const nextUrl = constructNextUrl(
      internalEvent.url,
      `/${detectedLocale}${NextConfig.trailingSlash ? "/" : ""}`,
    );
    const queryString = convertToQueryString(internalEvent.query);
    return {
      type: "core",
      statusCode: 307,
      headers: {
        Location: `${nextUrl}${queryString}`,
      },
      body: emptyReadableStream(),
      isBase64Encoded: false,
    };
  }
  return false;
}
