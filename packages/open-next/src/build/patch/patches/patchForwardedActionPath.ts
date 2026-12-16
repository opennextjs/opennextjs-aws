import type { NextConfig, RouteDefinition } from "types/next-types.js";
import { FORWARDED_ACTION_PLACEHOLDER } from "utils/forwardedAction.js";
import { isFilePath } from "utils/normalize-path.js";
import { getCrossPlatformPathRegex } from "utils/regex.js";
import logger from "../../../logger.js";
import { patchCode } from "../astCodePatcher.js";
import type { CodePatcher } from "../codePatcher.js";

// A whole dynamic segment of a route pattern: `/[id]`, `/[...slug]` or `/[[...slug]]`,
// optionally prefixed by an interception marker (`(.)`, `(..)`, `(..)(..)`, `(...)`).
// A static segment containing brackets (i.e. `/guide[beta]`) is kept.
const DYNAMIC_SEGMENT_REGEX =
  /(\/(?:\(\.\.\)\(\.\.\)|\(\.\.\.\)|\(\.\.\)|\(\.\))?)\[[^/]*\](?=\/|$)/g;

/**
 * The path to forward to, by route pattern.
 */
export type ForwardedPaths = Record<string, string>;

/**
 * The static and dynamic routes of the routes manifest, in matching order.
 */
type Routes = { static: RouteDefinition[]; dynamic: RouteDefinition[] };

/**
 * Returns a function returning the page a path is routed to.
 *
 * Static routes are matched before dynamic routes, as in the routing layer.
 *
 * @param routes The routes of the routes manifest
 * @returns The function returning the page a path is routed to, `undefined` when no route matches
 */
function createPageMatcher(
  routes: Routes,
): (path: string) => string | undefined {
  const matchers = [...routes.static, ...routes.dynamic].map(
    ({ page, regex }) => ({ page, regex: new RegExp(regex) }),
  );
  return (path) => matchers.find(({ regex }) => regex.test(path))?.page;
}

/**
 * Returns the App Router pages, the only pages a Server Action can be forwarded to.
 *
 * @param appPathRoutesManifest The app path routes manifest, the route of each app path
 * @returns The routes of the pages, not of the route handlers
 */
export function getAppPages(
  appPathRoutesManifest: Record<string, string>,
): Set<string> {
  return new Set(
    Object.entries(appPathRoutesManifest)
      .filter(([appPath]) => appPath.endsWith("/page"))
      .map(([, route]) => route),
  );
}

/**
 * Returns the path to forward to for each App Router page.
 *
 * Each dynamic segment is replaced by a placeholder.
 *
 * `/docs/_forwarded-action` is routed to `/docs/[id]` when that page exists, not to
 * `/docs/[...slug]`. Placeholders are appended to the path of a catch-all until it is routed to the
 * catch-all. No fixed number works for every app: a `[a]/[b]` or a `[a]/[...rest]` sibling takes
 * the paths with two segments.
 *
 * A route that no path reaches (i.e. shadowed by its siblings, or by a Pages Router page named
 * `_forwarded-action`) gets one placeholder per dynamic segment, see `getUnreachablePages`.
 *
 * With `trailingSlash`, a path without a trailing slash would be redirected: the path of every
 * route, static or dynamic, ends with a slash. Except when its last segment looks like a file
 * (`/docs/v1.2`, see `isFilePath`): the path with a trailing slash would be redirected instead.
 * Not with `skipTrailingSlashRedirect`, which disables the redirect: the slashes are left to the
 * app (i.e. its middleware), as in Next.
 *
 * Without `trailingSlash`, a path with a trailing slash would be redirected: with a `basePath`, the
 * path of the root page is empty (the request is sent to the `basePath`, not to `${basePath}/`).
 *
 * @param routes The static and dynamic routes of the routes manifest, in matching order
 * @param appPages The App Router pages, see `getAppPages`
 * @param config The Next config
 * @returns The path to forward to, for each page that is not forwarded to as it is
 */
export function getForwardedPaths(
  routes: Routes,
  appPages: Set<string>,
  {
    basePath,
    trailingSlash,
    skipTrailingSlashRedirect,
  }: Pick<
    NextConfig,
    "basePath" | "trailingSlash" | "skipTrailingSlashRedirect"
  > = {},
): ForwardedPaths {
  const addTrailingSlash = trailingSlash && !skipTrailingSlashRedirect;
  const removeTrailingSlash = !trailingSlash && !skipTrailingSlashRedirect;
  const getPage = createPageMatcher(routes);
  const getDepth = (path: string) => path.split("/").length;
  // A path deeper than every route only matches catch-alls, one more segment changes nothing.
  const maxDepth = Math.max(
    0,
    ...[...routes.static, ...routes.dynamic].map(({ page }) => getDepth(page)),
  );
  const withTrailingSlash = (path: string) =>
    addTrailingSlash && !path.endsWith("/") && !isFilePath(path)
      ? `${path}/`
      : path;

  const isAppPage = ({ page }: RouteDefinition) => appPages.has(page);

  const dynamicPaths = routes.dynamic.filter(isAppPage).map(({ page }) => {
    const path = page.replace(
      DYNAMIC_SEGMENT_REGEX,
      `$1${FORWARDED_ACTION_PLACEHOLDER}`,
    );
    const candidates = Array.from(
      { length: maxDepth + 2 - getDepth(path) },
      (_, index) =>
        `${path}${`/${FORWARDED_ACTION_PLACEHOLDER}`.repeat(index)}`,
    );
    return [
      page,
      withTrailingSlash(
        candidates.find((candidate) => getPage(candidate) === page) ?? path,
      ),
    ];
  });
  const staticPaths = routes.static
    .filter(isAppPage)
    .map(({ page }) => [
      page,
      page === "/" && basePath && removeTrailingSlash
        ? ""
        : withTrailingSlash(page),
    ]);

  return Object.fromEntries(
    [...staticPaths, ...dynamicPaths].filter(([page, path]) => page !== path),
  );
}

/**
 * Returns the pages whose forwarded path is routed to another page.
 *
 * A Server Action forwarded to such a page does not run.
 *
 * @param routes The routes of the routes manifest
 * @param paths The paths returned by `getForwardedPaths`
 * @returns The pages and the page their path is routed to, `undefined` when no route matches
 */
export function getUnreachablePages(
  routes: Routes,
  paths: ForwardedPaths,
): { page: string; path: string; routedTo?: string }[] {
  const getPage = createPageMatcher(routes);
  return Object.entries(paths).flatMap(([page, path]) => {
    // The empty path of the root page is the basePath
    const routedTo = getPage(path || "/");
    return routedTo === page ? [] : [{ page, path, routedTo }];
  });
}

// The manifests of the builds already warned about, the patch is applied to several files
const warnedManifests = new WeakSet<object>();

/**
 * Returns the source of the expression computing the path to forward to.
 *
 * A route that is not in `paths` (i.e. a static route, unless a trailing slash is added or it is
 * the root page with a basePath) is forwarded to as it is.
 *
 * @param pathname The source of the expression holding the route pattern
 * @param paths The path to forward to, by route pattern
 * @returns The source of the expression
 */
export function getForwardedPathExpression(
  pathname: string,
  paths: ForwardedPaths,
): string {
  // `$` is escaped so that a route is never read as a meta variable of the rule
  const pathsSource = JSON.stringify(paths).replaceAll("$", "\\u0024");
  return `(${pathsSource})[${pathname}] ?? ${pathname}`;
}

/**
 * Returns the rule replacing the path of a forwarded Server Action request.
 *
 * When a Server Action is posted to a page whose bundle does not contain it, Next forwards the
 * request over HTTP to a page that does (`createForwardedActionResponse`). The path of that
 * request is the route pattern of the target page, i.e. `/items/[id]/edit`, and Next skips the
 * rendering of the page for a forwarded request, the values of the params are not used.
 *
 * OpenNext has no local server to receive the request, it is sent to the public origin where the
 * route pattern is rejected twice:
 * - AWS Lambda function URLs answer `400` to a path containing a literal `[` or `]`
 * - the routing layer sends a path containing a placeholder to the 404 page, encoded or not
 *   (see `hasRouteParamPlaceholder`)
 * Next then replies `200 {}` or `409` and the action never runs.
 *
 * The path is looked up in `paths`, computed at build time from the routes manifest.
 *
 * The pattern only matches plain identifiers: the request following a redirect from an action
 * (`${origin}${url.pathname}${url.search}`) and the patched code do not match.
 *
 * @param paths The path to forward to, by route pattern
 * @returns The ast-grep rule, in yaml format
 */
export function createRule(paths: ForwardedPaths): string {
  const fix = `new URL(\`\${$ORIGIN}\${$BASE_PATH}\${${getForwardedPathExpression("$PATHNAME", paths)}}\`)`;
  return `
rule:
  pattern: new URL(\`\${$ORIGIN}\${$BASE_PATH}\${$PATHNAME}\`)
  # In the block that flags the request as forwarded
  inside:
    kind: statement_block
    stopBy: end
    has:
      kind: expression_statement
      has: { kind: string_fragment, regex: ^x-action-forwarded$, stopBy: end }

constraints:
  ORIGIN: { kind: identifier }
  BASE_PATH: { kind: identifier }
  PATHNAME: { kind: identifier }

# A JSON string is a valid yaml string, whatever the routes contain
fix: ${JSON.stringify(fix)}
`;
}

/**
 * Rule not forwarding a Server Action request that was already forwarded.
 *
 * The forwarded request can reach a page that does not bundle the action either (i.e. a misrouted
 * request, or a middleware rewrite). Next < 16.3 would forward it again, in a loop. Next 16.3 added
 * the same check (`actionId && !actionWasForwarded`).
 *
 * The patch is applied to every Next version on purpose. It is redundant but harmless on Next 16.3+,
 * and it keeps the rule tested against the real runtime of the latest Next (see the `.next.test`).
 *
 * The condition is the target page passed to the forwarding function: `if (worker)` becomes
 * `if (worker && !req.headers["x-action-forwarded"])`.
 */
export const forwardOnceRule = `
rule:
  pattern: ($WORKER)
  inside:
    kind: if_statement
    field: condition
    has:
      stopBy: end
      pattern: "await $FORWARD($REQ, $RES, $HOST, $WORKER, $$$ARGS)"

constraints:
  WORKER: { kind: identifier }

fix: ($WORKER && !$REQ.headers["x-action-forwarded"])
`;

export const patchForwardedActionPath: CodePatcher = {
  name: "patch-forwarded-action-path",
  patches: [
    {
      // Production servers only load the compiled runtimes, not `app-render/action-handler.js`
      pathFilter: getCrossPlatformPathRegex(
        String.raw`app-page[\w-]*\.runtime\.prod\.js$`,
        { escape: false },
      ),
      contentFilter: /x-action-forwarded/,
      patchCode: async ({ code, manifests }) => {
        const { routes } = manifests.routesManifest;
        const paths = getForwardedPaths(
          routes,
          getAppPages(manifests.appPathRoutesManifest),
          manifests.config,
        );
        const unreachable = getUnreachablePages(routes, paths);
        if (unreachable.length > 0 && !warnedManifests.has(manifests)) {
          warnedManifests.add(manifests);
          const warning = [
            "No path is routed to these pages, a Server Action forwarded to them will not run:",
            ...unreachable.map(
              ({ page, path, routedTo }) =>
                `- ${page}: ${path} is routed to ${routedTo ?? "no page"}`,
            ),
          ].join("\n");
          logger.warn(warning);
        }
        return patchCode(patchCode(code, createRule(paths)), forwardOnceRule);
      },
    },
  ],
};
