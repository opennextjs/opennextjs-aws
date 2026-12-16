# open-next

## 4.3.1

### Patch Changes

- [#1415](https://github.com/opennextjs/opennextjs-aws/pull/1415) [`c542cdc`](https://github.com/opennextjs/opennextjs-aws/commit/c542cdc5be664cb0ee162e5addf8a550520b8da6) Thanks [@vicb](https://github.com/vicb)! - chore: bump Next.js dependencies

  Bump Next.js dependencies following [the security release on Dec 15](https://nextjs.org/blog/december-2026-security-release)

  - Next.js 15.5.31 and 16.5.2
  - sharp to 0.35.6 in the image optimization function

- [#1416](https://github.com/opennextjs/opennextjs-aws/pull/1416) [`dce17f5`](https://github.com/opennextjs/opennextjs-aws/commit/dce17f5e2cb8aa4bad0916d458bf692d680525c2) Thanks [@vicb](https://github.com/vicb)! - fix: use the canonical pathname for data requests and file-like paths with `trailingSlash`

  With `trailingSlash: true`:

  - A data request (`/_next/data/<buildId>/<path>.json`) is now routed with the pathname of its route, including the trailing slash, as in Next.js.
  - A path whose last segment looks like a file (e.g. `/docs/v1.2/`) is now redirected to remove the trailing slash. A file name uses the same definition as Next.js (e.g. `/a~.txt` no longer gets a trailing slash), and ISR revalidations and forwarded Server Actions target such paths without a trailing slash.

  Without `trailingSlash`, the data request for the index page with a `basePath` (`<basePath>/_next/data/<buildId>/index.json`) is no longer redirected to the page.

- [#1419](https://github.com/opennextjs/opennextjs-aws/pull/1419) [`d5f37a8`](https://github.com/opennextjs/opennextjs-aws/commit/d5f37a8bb167ac8b80a6ffc5f5a39065389e0e53) Thanks [@vicb](https://github.com/vicb)! - fix: decode the percent-encoded unreserved characters of the pathname before routing

  A pathname and the same pathname with a percent-encoded unreserved character (`A-Z a-z 0-9 - . _ ~`) are equivalent, e.g. `/docs/s%65cret` and `/docs/secret` (see [RFC 3986](https://datatracker.ietf.org/doc/html/rfc3986#section-6.2.2.2)). They were not handled as a single pathname:

  - Next.js decodes the route params, so both select `/docs/[slug]` with the same slug, but the middleware and the `headers`, `redirects` and `rewrites` of `next.config` received two different pathnames,
  - the rest of a route is matched as received, so `/d%6Fcs/secret` did not select `/docs/[slug]`.

  These characters are now decoded before a request is routed: the middleware, the `next.config` routes and Next.js all receive `/docs/secret`.

  Notes:

  - The other escapes are not decoded (e.g. `%2F`, `%40`, `%20`, `%C3%A9`, `%25`), only uppercased (`%c3%a9` -> `%C3%A9`). A middleware that compares a pathname containing such characters should compare the decoded pathname. Check the route params instead when the pathname can contain an encoded `/`: `/files/private%2Fsalary.pdf` decodes to `/files/private/salary.pdf` but selects `/files/[...path]` with the single segment `private/salary.pdf`.
  - A middleware check or a `next.config` rule written with lowercase escapes (e.g. `/caf%c3%a9`) must use uppercase escapes (`/caf%C3%A9`).
  - The route params are already decoded: decoding them again turns `/docs/s%2565cret` into `secret`.
  - A pathname with a `%` that does not start an escape (e.g. `/docs/%ZZ`) is routed as received.
  - A route can now be reached through an encoded spelling of its static segments: `/%61bout` serves `/about`, it was a 404. Rules that compare the pathname in front of the app (e.g. a firewall or a proxy) should decode it first.

- [#1406](https://github.com/opennextjs/opennextjs-aws/pull/1406) [`f3f91b3`](https://github.com/opennextjs/opennextjs-aws/commit/f3f91b358159ece0e07f9814c41144d1c25ddd63) Thanks [@Adnan-Husayn](https://github.com/Adnan-Husayn)! - fix: respect `headersAndCookiesPriority` on cache-interception results

  With `dangerous.enableCacheInterception`, `next.config` and middleware headers always overwrote the headers of the cached response, ignoring `headersAndCookiesPriority: () => "handler"`. The option is now honored, as it already was on the server path, and receives the same event (including the middleware response headers).

  `set-cookie` headers from the middleware and `next.config` are now merged with the cached cookies instead of replacing them.

- [#1417](https://github.com/opennextjs/opennextjs-aws/pull/1417) [`36496b7`](https://github.com/opennextjs/opennextjs-aws/commit/36496b78752f90d3b4006d72d89b0d7a52f6a819) Thanks [@vicb](https://github.com/vicb)! - fix: keep a private `Cache-Control` set by a page or route over the middleware and `next.config` headers

  The `Cache-Control` from the middleware or the `next.config` `headers()` replaced the one set by the page or route. A per-user response marked `Cache-Control: private, no-store` by `getServerSideProps`, `getInitialProps`, an API route or an App Router route handler, or a draft mode page, could then be sent with a cacheable value (e.g. `public, s-maxage=600`) and stored by a CDN.

  With the default middleware priority, unqualified `private` (no shared storage), `no-store` (no storage), and `no-cache` (validate before reuse) restrictions from either source are preserved. For example, `public, no-cache` from `next.config` cannot weaken a handler's `private, no-store`.

  The same restrictions are now also kept when OpenNext sets its own cache policy afterwards: the public policy of static HTML pages, the shortened `s-maxage` of ISR cache hits and stale responses, and the routing headers applied to responses served by the cache interceptor (`enableCacheInterception`).

  On pages outside draft mode, `private, no-cache, no-store, max-age=0, must-revalidate` is indistinguishable from Next.js's dynamic default. Middleware or `next.config` can still replace that exact string even when the page sets it explicitly. Use `private, no-store` for per-user pages. This exception does not apply to recognized Pages API routes or App Router route handlers.

  Headers passed to `res.writeHead()` now go through the same merge, and a `Set-Cookie` passed there is no longer dropped.

  Other behaviour changes that follow from this:

  - A handler `no-cache` now wins over a middleware or `next.config` `public, s-maxage=600`, so a CDN revalidates the response on every request.
  - A middleware or `next.config` `private` or `no-store` now wins over the public policy of static HTML pages.
  - An ISR response with `private` or `no-cache` keeps its `Cache-Control` instead of getting the shortened `s-maxage`.

  With `headersAndCookiesPriority` returning `"handler"`, the handler `Cache-Control` still wins outright.

- [#1418](https://github.com/opennextjs/opennextjs-aws/pull/1418) [`22a8037`](https://github.com/opennextjs/opennextjs-aws/commit/22a8037c0595215700ee244b94add137e914173c) Thanks [@vicb](https://github.com/vicb)! - fix: route a path without a locale with the default locale

  With i18n, a path without a locale (e.g. `/pricing`) is now routed with the domain default locale or `i18n.defaultLocale`, as in Next.js 15 and 16.

- [#1229](https://github.com/opennextjs/opennextjs-aws/pull/1229) [`20218a0`](https://github.com/opennextjs/opennextjs-aws/commit/20218a0a2626dde32f1ff9b1dbf1dd0f2bc31528) Thanks [@rome2o](https://github.com/rome2o)! - fix: render the app's 404 page for Pages Router `notFound: true` results regardless of the working directory

  When a Pages Router `getServerSideProps` or `getStaticProps` returned `{ notFound: true }` in runtimes where the working directory differs from the server directory, Next.js served a bare `This page could not be found` response instead of the app's 404 page. The router server context is now also registered under the build-time project directory so the 404 page is rendered.

## 4.3.0

### Minor Changes

- [#1337](https://github.com/opennextjs/opennextjs-aws/pull/1337) [`d3a89f1`](https://github.com/opennextjs/opennextjs-aws/commit/d3a89f15980a6b5a06a4c26d45d06f78f9b62127) Thanks [@insoutt](https://github.com/insoutt)! - fix: serve cached 404 pages when `getStaticProps` returns `notFound: true`

  Previously, Pages Router routes returning `{ notFound: true }` from `getStaticProps` were not cached, causing every repeat request to re-run `getStaticProps` and `fallback: true` routes to serve the fallback shell instead of a 404. These 404 responses are now cached and revalidated like with `next start`.

  Each path that is not found is now stored in the incremental cache. Return `revalidate` along with `notFound: true` so that a path created later stops being a 404: without it, the cached 404 is kept until the next deployment. To keep the previous behavior (i.e. when random paths could fill your cache), set `cachePagesNotFound: false` in `open-next.config.ts`.

  Note for custom incremental cache overrides: these entries are stored with a new `type: "notFound"`. Overrides that only store and return the value as-is need no change, overrides that inspect the entry `type` should handle it.

### Patch Changes

- [#1362](https://github.com/opennextjs/opennextjs-aws/pull/1362) [`55156d9`](https://github.com/opennextjs/opennextjs-aws/commit/55156d97a39668d9f0cf6ea93d6208c508166488) Thanks [@cYoren](https://github.com/cYoren)! - fix: apply every matching afterFiles and fallback rewrite

  `afterFiles` and `fallback` rewrites stopped at the first matching rule, so a rule whose destination matched a later rule was never applied. Like Next.js, the rules are now evaluated in order, each one against the result of the previous one, until the path resolves to a public file, `/_next/image`, a page or an API route.

  A path that a `fallback: false` page does not pregenerate does not stop the evaluation, so a later `afterFiles` or `fallback` rule can still match it. This now also works when the path has a trailing slash or a locale.

  On AWS, the default asset resolver does not know the public files, so a rewrite to a public file does not stop the evaluation (it was already not served before). See [#1392](https://github.com/opennextjs/opennextjs-aws/issues/1392).

- [#1398](https://github.com/opennextjs/opennextjs-aws/pull/1398) [`d1c1f8e`](https://github.com/opennextjs/opennextjs-aws/commit/d1c1f8ef565815f03a91e81b42671ce64ce5e51a) Thanks [@vicb](https://github.com/vicb)! - fix: regenerate a stale fallback shell in the background

  With `cacheComponents`, a path outside `generateStaticParams` is served from the fallback shell of the route. Once the shell was stale, it was served until it expired. Next.js now regenerates it in the background, as with `next start`.

  The regeneration runs in the server function instead of going through the revalidation queue:

  - With the buffered `aws-lambda` wrapper, the response that serves the stale shell waits for the regeneration to finish, as with `after()`. The streaming wrappers don't wait.
  - The regeneration is not deduplicated across instances: each instance that serves the stale shell while it is being regenerated regenerates it too.

- [#1401](https://github.com/opennextjs/opennextjs-aws/pull/1401) [`32b97ca`](https://github.com/opennextjs/opennextjs-aws/commit/32b97cab0980d52765b1af2315037b23a4323805) Thanks [@dhananjay6561](https://github.com/dhananjay6561)! - fix: ignore a malformed `Accept-Language` header instead of failing the request

  With locale detection on, a header the parser rejects (e.g. `en-US,en;q=0.9;q=0.9`) threw and the request failed with a 500. Like Next.js, the header is now ignored and the locale comes from the domain, the `NEXT_LOCALE` cookie or the default locale.

- [#1389](https://github.com/opennextjs/opennextjs-aws/pull/1389) [`fc7edd0`](https://github.com/opennextjs/opennextjs-aws/commit/fc7edd03a148760f3fcf738ac52d0d1b7b2f44b9) Thanks [@dhananjay6561](https://github.com/dhananjay6561)! - fix: redirect when a middleware `next()` or internal rewrite response has a redirect status and a `location` header

  Next.js ends routing with a redirect in that case, OpenNext was continuing to route the request instead.

- [#1389](https://github.com/opennextjs/opennextjs-aws/pull/1389) [`fc7edd0`](https://github.com/opennextjs/opennextjs-aws/commit/fc7edd03a148760f3fcf738ac52d0d1b7b2f44b9) Thanks [@dhananjay6561](https://github.com/dhananjay6561)! - fix: keep the status code of a `NextResponse.next()` middleware response

  A middleware returning `NextResponse.next({ status: 404 })` served the page with a `200`, because the middleware status was only kept for a rewrite. Next.js keeps it, so a non-200 status set with `NextResponse.next()` is now applied to the response as well.

- [#1397](https://github.com/opennextjs/opennextjs-aws/pull/1397) [`3e5dd80`](https://github.com/opennextjs/opennextjs-aws/commit/3e5dd80a24a45a9ef175f292152eeba637f88e7f) Thanks [@parth-access](https://github.com/parth-access)! - fix: only count a postponed revalidation response as a success when the page was revalidated

  Next.js omits `x-nextjs-cache` on a response with a postponed (PPR) part, so the revalidation queue accepted any `x-nextjs-postponed: 1` response as a success, even when the page was served from the cache without being regenerated (e.g. with a wrong preview mode id after a blue/green deploy).

  The server now sets `x-opennext-revalidated: 1` on the response to an ISR revalidation request (one that sent the preview mode id), and the revalidation function requires it for postponed responses. During an upgrade, a revalidation function from this version in front of an older server rejects PPR revalidations until the server is updated (SQS retries them).

- [#1386](https://github.com/opennextjs/opennextjs-aws/pull/1386) [`c42f6fa`](https://github.com/opennextjs/opennextjs-aws/commit/c42f6fa7accdd8b89d69ada3683f469c657ccac7) Thanks [@parth-access](https://github.com/parth-access)! - fix: revalidate a stale PPR page in the background

  A page with a static shell and a postponed part was served stale forever once its entry was stale, after `revalidateTag(tag, "max")` or once the `revalidate` time of a `cacheLife` had elapsed.

  - Queue the revalidation whenever Next.js serves a stale entry, even when `x-nextjs-cache` is omitted on a response with a postponed part.
  - Treat `HEAD` revalidation responses with `x-nextjs-postponed: 1` (and no `x-nextjs-cache`) as successful in the revalidate adapter so SQS does not retry them.
  - Repeated `revalidateTag(tag, "max")` calls on the same page within 5 minutes are no longer dropped by SQS FIFO deduplication.

  Revalidations are now deduplicated on the time of the cache entry, also for an entry stale by tag. An incremental cache that returns a different `lastModified` for the same entry on different instances (e.g. `multi-tier-ddb-s3` falls back to `Date.now()`) can queue several revalidations of a stale entry.

- [#1396](https://github.com/opennextjs/opennextjs-aws/pull/1396) [`688e20c`](https://github.com/opennextjs/opennextjs-aws/commit/688e20c7ce37073efe383cd26f726f25129cb203) Thanks [@vicb](https://github.com/vicb)! - fix: require the preview mode id to treat a request as an ISR revalidation

  A request was treated as an ISR revalidation when it sent `x-isr: 1`, which any client can do. Such a request did not queue the revalidation of a stale page. `x-prerender-revalidate` must now also match the preview mode id, as already required to bypass the middleware.

## 4.2.2

### Patch Changes

- [#1375](https://github.com/opennextjs/opennextjs-aws/pull/1375) [`d8ba25c`](https://github.com/opennextjs/opennextjs-aws/commit/d8ba25c61e918e9825a0942cdceef115c1285bfa) Thanks [@dhananjay6561](https://github.com/dhananjay6561)! - fix: read the request cookies correctly with the `aws-apigw-v1`, `aws-apigw-v2` and `aws-cloudfront` converters

  With these converters, the cookie `has`/`missing` conditions and the `NEXT_LOCALE` cookie now work as they do with `next start`. With `aws-apigw-v1` and `aws-cloudfront`, a request sending its cookies in several `Cookie` headers no longer loses some of them.

- [#1356](https://github.com/opennextjs/opennextjs-aws/pull/1356) [`6e32abd`](https://github.com/opennextjs/opennextjs-aws/commit/6e32abd6960f0b709542589f8d7701f8406827af) Thanks [@afgoulart](https://github.com/afgoulart)! - fix: match `redirects` and `headers` case-insensitively

  As with Next.js, the `headers()` and `redirects()` of `next.config` now match paths case-insensitively (e.g. `/About` matches `/about`), unless `experimental.caseSensitiveRoutes` is enabled.

- [#1359](https://github.com/opennextjs/opennextjs-aws/pull/1359) [`86dd247`](https://github.com/opennextjs/opennextjs-aws/commit/86dd247e23942ece31f118622e896b4f2736178a) Thanks [@sustinbebustin](https://github.com/sustinbebustin)! - fix(express-dev): include the port in `__NEXT_PRIVATE_ORIGIN`

  The origin was built from `req.hostname`, which does not include the port. Requests sent by Next to its own origin (i.e. a forwarded Server Action) failed locally with `ECONNREFUSED`. The origin now uses the port the server listens on.

- [#1359](https://github.com/opennextjs/opennextjs-aws/pull/1359) [`86dd247`](https://github.com/opennextjs/opennextjs-aws/commit/86dd247e23942ece31f118622e896b4f2736178a) Thanks [@sustinbebustin](https://github.com/sustinbebustin)! - fix: serve the 404 page for the paths that a `fallback: false` route does not prerender with a `basePath`

  With a `basePath`, the paths that a `fallback: false` route (or a `dynamicParams = false` page) does not prerender were rendered instead of being sent to the 404 page.

- [#1359](https://github.com/opennextjs/opennextjs-aws/pull/1359) [`86dd247`](https://github.com/opennextjs/opennextjs-aws/commit/86dd247e23942ece31f118622e896b4f2736178a) Thanks [@sustinbebustin](https://github.com/sustinbebustin)! - fix: run Server Actions forwarded to a dynamic route

  A Server Action posted to a page that does not bundle it is forwarded by Next to a page that does, using the route pattern as the path (i.e. `/items/[id]/edit`). That request never reached the action: Lambda function URLs answer `400` to a path containing literal brackets and, since 4.1.15, the routing layer sends a path containing a dynamic segment placeholder to the 404 page. The client received "An unexpected response was received from the server" or "Failed to find Server Action".

  The dynamic segments of the forwarded path are now replaced by `_forwarded-action` (i.e. `/items/_forwarded-action/edit`). This also works for:

  - catch-all routes shadowed by a dynamic sibling (i.e. `/docs/[...slug]` next to `/docs/[id]`),
  - routes with `dynamicParams = false`,
  - apps with `trailingSlash: true`.

  A request is forwarded only once, as in Next.js 16.3+. The build warns about the pages that a forwarded Server Action can not reach.

  Middleware sees `_forwarded-action` in the dynamic segments of the forwarded request, where Next.js passes the route pattern (i.e. `[id]`).

- [#1378](https://github.com/opennextjs/opennextjs-aws/pull/1378) [`af4c4d8`](https://github.com/opennextjs/opennextjs-aws/commit/af4c4d881d86322f23cd97c40f02db3a6b85c9d9) Thanks [@shosei1121](https://github.com/shosei1121)! - fix: install the function dependencies (e.g. `sharp`) when building on Windows, and improve the error when the install fails

- [#1384](https://github.com/opennextjs/opennextjs-aws/pull/1384) [`ce0cb8a`](https://github.com/opennextjs/opennextjs-aws/commit/ce0cb8a31a2e57a257ae4997092caa7ce6fa1bd6) Thanks [@vicb](https://github.com/vicb)! - fix: support Next.js 16.5 in the image optimization function

  The `@next/safe-image-optimization` package is no longer bundled, which fixes the build. The function still uses `sharp`; `experimental.imgOptSafeMode` is not supported.
  The calls to `fetchInternalImage` and `imageOptimizer` are updated for their new Next.js 16.5 signatures.

- [#1385](https://github.com/opennextjs/opennextjs-aws/pull/1385) [`db318d9`](https://github.com/opennextjs/opennextjs-aws/commit/db318d9bc3628823015347771d732bf41742e870) Thanks [@vicb](https://github.com/vicb)! - fix: keep the `fetch` and `unstable_cache` entries during an ISR revalidation with Next.js 16.5

  Next.js 16.5 moved the on-demand revalidation check from the `fetch` and `unstable_cache` call sites to `IncrementalCache#get`, which the `patch-*-for-isr` patches did not cover. Every ISR revalidation regenerated those entries.

- [#1380](https://github.com/opennextjs/opennextjs-aws/pull/1380) [`1a6e050`](https://github.com/opennextjs/opennextjs-aws/commit/1a6e0506ba537ded2cd6a2b02c3b0eb4ec8b7b32) Thanks [@vicb](https://github.com/vicb)! - fix: keep the `use cache` and `unstable_cache` entries during an ISR revalidation

  The background revalidation of an ISR page regenerated every `use cache` entry of the page, not only the expired ones:

  - with Next.js 16.2 and later,
  - with webpack, when `use cache` is bundled in the page instead of a shared chunk.

  It also regenerated every `unstable_cache` entry with webpack, when `unstable_cache` is bundled in the page instead of a shared chunk.

## 4.2.1

### Patch Changes

- [#1371](https://github.com/opennextjs/opennextjs-aws/pull/1371) [`010cb95`](https://github.com/opennextjs/opennextjs-aws/commit/010cb95690d6cbc4594d7bbfa109dd78fd70cfe1) Thanks [@vicb](https://github.com/vicb)! - fix: run the middleware and apply the `next.config` routes for every request of an app using `i18n`

  A middleware `matcher` and the `headers()`, `redirects()` and `rewrites()` of `next.config` were skipped for some requests of an app using `i18n`:

  - with a `basePath`, for the requests under the basePath;
  - with a locale that has uppercase letters (e.g. `en-US`), for the paths starting with that locale (e.g. `/en-US/page`);
  - for a middleware `matcher` targeting the default locale only (e.g. `/en/page/:path*` with `locale: false`), when the `NEXT_LOCALE` cookie or the `Accept-Language` header selects another locale (the middleware only).

  They now apply as they do with `next start`. Check that they behave as expected: they did not run on OpenNext before.

  A middleware without a `matcher` might need to be updated. For the visitors whose `NEXT_LOCALE` cookie or `Accept-Language` header selects a locale other than the default one, `request.nextUrl.pathname` included the basePath or a locale. It is now the path without them (e.g. `/page`), as for the other visitors:

  - With a `basePath` (e.g. `/docs`), `request.nextUrl.basePath` was `""` and `pathname` was `/docs/page`. A check on `/docs/page` no longer matches, compare with `/page`. A URL built from `request.nextUrl` (e.g. `clone()`) now keeps the basePath: `/docs/fr/other` instead of `/fr/other`.
  - For a URL starting with a locale that has uppercase letters (e.g. `/en-US/page`), `pathname` was `/en-US/page` and `locale` the visitor's locale. They are now `/page` and `en-US`.

  With a `basePath`, `request.nextUrl.locale` is now always the default locale for an API route, as it is without a basePath.

  A rewrite to an API route now also works for a locale that starts with another locale (e.g. `en-US` and `en`), and the domains of `i18n.domains` are detected when the `Host` header has a port or uppercase letters.

- [#1369](https://github.com/opennextjs/opennextjs-aws/pull/1369) [`96a920c`](https://github.com/opennextjs/opennextjs-aws/commit/96a920c12282d3807a3d1698ceb2db7d8286bd49) Thanks [@vicb](https://github.com/vicb)! - fix: require a path separator after the buildId in `/_next/data` requests

  A request is handled as a data request only when its path starts with `<basePath>/_next/data/<buildId>/`. Any other path under `<basePath>/_next/data/` now gets a 404, including with a basePath.

  The rewritten data request URL is also built from the original origin so that the path can never change it.

- [#1364](https://github.com/opennextjs/opennextjs-aws/pull/1364) [`ebb88ab`](https://github.com/opennextjs/opennextjs-aws/commit/ebb88abb2c8f0edece6efb7d50a1a7d4ec8a5847) Thanks [@vicb](https://github.com/vicb)! - fix: respond with a 500 when the body stream errors before its first chunk

  A route returning a stream that errored before its first chunk (e.g. an aborted or timed out `fetch` body) never got a response: streaming wrappers hung until a timeout and non-streaming wrappers returned an empty 200.

  An empty, non-cacheable 500 is now returned.

- [#1363](https://github.com/opennextjs/opennextjs-aws/pull/1363) [`7d7d05f`](https://github.com/opennextjs/opennextjs-aws/commit/7d7d05f0ef1963fc3e7f707f5b47fba689c897a4) Thanks [@vicb](https://github.com/vicb)! - fix: answer a 500 when the response head can not be written in the `node` and `express-dev` wrappers

  A response with an invalid header, e.g. a Pages API route setting a header value containing a newline before `res.send()`, was never answered: `TypeError [ERR_INVALID_CHAR]: Invalid character in header content` was logged and the request stayed pending until the client gave up. It is now answered with a 500 that keeps the headers set before the invalid one, like `next start` does.

- [#1370](https://github.com/opennextjs/opennextjs-aws/pull/1370) [`c1019d3`](https://github.com/opennextjs/opennextjs-aws/commit/c1019d37d8db300d7d4b67bef92f00eddc9b5eb4) Thanks [@vicb](https://github.com/vicb)! - fix: match the middleware against the normalized pathname

  The request path is normalized with the URL parser before routing, as Next.js 16 does: dot segments (`..`, `%2e%2e`, ...) are resolved, a raw backslash is handled as a slash, and tabs, new lines and a raw `#fragment` are removed. The middleware, `headers()` and `redirects()` then apply to the path that is served.

  - A path ending with a dot segment (e.g. `/page/.`) gets the trailing slash redirect.
  - A data request whose page path is not normalized once `.json` is removed (e.g. `/_next/data/<buildId>/page/..json`) is answered with a 404.
  - A data request redirected to its page because of a trailing slash no longer keeps the internal `__nextDataReq` query parameter in the location, and a query containing a second `?` is no longer cut.

  No change is required in application code.

## 4.2.0

### Minor Changes

- [#1349](https://github.com/opennextjs/opennextjs-aws/pull/1349) [`c4f9162`](https://github.com/opennextjs/opennextjs-aws/commit/c4f91620ea78bb17a12d9db1a5ef8ee07e9e1b62) Thanks [@nicholas-c](https://github.com/nicholas-c)! - feat: add the `aws-web-function` wrapper for AWS Lambda Web Functions

  A Web Function runs an HTTP server that Lambda routes requests to, so there is no event handler or API Gateway in front of it. The wrapper is the `node` wrapper (use it with the `node` converter) that binds the host and port in `AWS_LAMBDA_HTTP_ENDPOINT`, falling back to `PORT` outside a Web Function, and provides `waitUntil` so deferred work such as revalidation messages is awaited. A failing request is answered with a 500 instead of crashing the server, and on `SIGTERM` the wrapper waits up to 800ms for in-flight `waitUntil` work before exiting, within the 1 second Lambda allows.

  ```ts
  export default {
    default: {
      override: {
        wrapper: "aws-web-function",
        converter: "node",
      },
    },
  };
  ```

### Patch Changes

- [#1361](https://github.com/opennextjs/opennextjs-aws/pull/1361) [`0eeaf1b`](https://github.com/opennextjs/opennextjs-aws/commit/0eeaf1b5a5b1ed880048534947fce3a3758c19a1) Thanks [@vicb](https://github.com/vicb)! - fix: honor `dangerous.disableTagCache` when reading `"use cache"` entries

  The composable cache handler checked the tag cache even when it was disabled, so a failing tag cache backend turned a cache hit into a miss. The tag cache is no longer checked when `dangerous.disableTagCache` is set.

- [#1349](https://github.com/opennextjs/opennextjs-aws/pull/1349) [`c4f9162`](https://github.com/opennextjs/opennextjs-aws/commit/c4f91620ea78bb17a12d9db1a5ef8ee07e9e1b62) Thanks [@nicholas-c](https://github.com/nicholas-c)! - fix: answer a request that fails in the `node` wrapper with a 500

  A failure while converting or handling a request was an unhandled rejection, which crashed the server and every concurrent request. The `node` and `aws-web-function` wrappers now share one server implementation that answers 500, or destroys the response once its headers were sent.

- [#1350](https://github.com/opennextjs/opennextjs-aws/pull/1350) [`2929f42`](https://github.com/opennextjs/opennextjs-aws/commit/2929f42119ee9a4fc58ef3facf24fb75a939b73f) Thanks [@tbarisic](https://github.com/tbarisic)! - fix: queue one revalidation per stale cache entry

  The deduplication id of a revalidation message included a hash of the response body, so a document request, an RSC request and each segment prefetch of the same stale entry all queued their own revalidation.

- [#1193](https://github.com/opennextjs/opennextjs-aws/pull/1193) [`ef78454`](https://github.com/opennextjs/opennextjs-aws/commit/ef7845463de5af0323ebd1458dc80d52e99ab984) Thanks [@conico974](https://github.com/conico974)! - feat: add an experimental `onTagCacheResult` callback to the entries returned by the incremental cache

  The callback and its `TagCacheResult` type are experimental: they may change in a minor or patch release.

  An incremental cache can set `onTagCacheResult` on an entry returned by `get`. OpenNext calls it once the tag verdict is known, even when tag checks are skipped. The callback receives `hasBeenRevalidated`, `isStaleFromTag` and, from the cache interceptor, `isStaleFromTime`.
  As the callback is attached to the entry, the verdict always applies to that read, even when a key is read several times concurrently.
  It allows e.g. a regional cache to only be populated with entries that are neither revalidated nor stale.
  Errors thrown by the callback are logged and do not affect how the entry is used.

  The cache interceptor computes `isStaleFromTime` once before invoking the callback. The response headers and revalidation queue use that same timing snapshot, even if the callback changes the entry’s `revalidate` interval.

  The `x-next-cache-tags` header is no longer removed from the cached value when its tags are read.

## 4.1.16

### Patch Changes

- [#1233](https://github.com/opennextjs/opennextjs-aws/pull/1233) [`50e1b39`](https://github.com/opennextjs/opennextjs-aws/commit/50e1b39dc1fffbe3f1f553754e7da956086e96d9) Thanks [@laiskajoonas](https://github.com/laiskajoonas)! - fix: match `fallback: false` routes against the decoded pathname

  A prerendered page whose path contains a percent-encoded character (e.g. a space or a non-ASCII character) used to return a 404.

- [#1344](https://github.com/opennextjs/opennextjs-aws/pull/1344) [`88357ab`](https://github.com/opennextjs/opennextjs-aws/commit/88357ab903cd467babf0b180b1bb597ac4e23b0e) Thanks [@vicb](https://github.com/vicb)! - fix: do not expose more Next.js internal headers on the middleware response

  Like Next.js, the internal `x-middleware-redirect` and `x-middleware-refresh` headers are now dropped from the middleware response.

- [#1346](https://github.com/opennextjs/opennextjs-aws/pull/1346) [`af81492`](https://github.com/opennextjs/opennextjs-aws/commit/af81492dcd9f39d53e03f35445cb26f3c42e8e61) Thanks [@vicb](https://github.com/vicb)! - fix: send the time of entries made stale by a tag to the revalidation queue

  For pages made stale by `revalidateTag`, the revalidation queue message had `lastModified: 1` instead of the time of the cache entry. It now has the time of the entry, so queues can skip messages for entries that were revalidated since. Deduplication is unchanged.

- [#1339](https://github.com/opennextjs/opennextjs-aws/pull/1339) [`2bddde9`](https://github.com/opennextjs/opennextjs-aws/commit/2bddde930abc3051a3df3c0f3dd0c090d0520009) Thanks [@DarionHernandez](https://github.com/DarionHernandez)! - fix: do not copy `next.config` headers onto the request headers

  Like Next.js, `next.config` `headers()` now only go on the response, while the middleware response headers go on both the response and the request. A `Content-Security-Policy` in `next.config` no longer replaces the one the middleware set on the request, so Next.js finds the nonce and adds it to its scripts.

  `next.config` header names are now lowercased, so a `next.config` header and a middleware header that only differ by case (e.g. `X-Foo` and `x-foo`) end up as a single response header.

  Behavior change: `headers().get()` no longer returns a header that only `next.config` `headers()` sets, and external rewrites no longer forward it to the upstream.

- [#1351](https://github.com/opennextjs/opennextjs-aws/pull/1351) [`dc84488`](https://github.com/opennextjs/opennextjs-aws/commit/dc84488c3d9560b27b41dd91d6fae14c7b170e61) Thanks [@vicb](https://github.com/vicb)! - fix: strip the internal `next-resume` header from incoming requests

  The internal `next-resume` header is now stripped from incoming requests, matching Next.js.

- [#1347](https://github.com/opennextjs/opennextjs-aws/pull/1347) [`6fee779`](https://github.com/opennextjs/opennextjs-aws/commit/6fee7791bc8d7b4cfd595739682e8cd80b62e3ed) Thanks [@kremnyi](https://github.com/kremnyi)! - chore: update `@node-minify/core` and `@node-minify/terser` to 10.5

  Version 9 of `@node-minify/core` pins `glob@10.3.3`, which `npm audit` reports as GHSA-5j98-mcp5-4vw2. Version 10.5 does not depend on `glob`. Files that minify to an empty output (i.e. empty or comment-only files) are no longer reported as failed, because version 10 rejects empty output by default.

## 4.1.15

### Patch Changes

- [#1342](https://github.com/opennextjs/opennextjs-aws/pull/1342) [`9564cb4`](https://github.com/opennextjs/opennextjs-aws/commit/9564cb4538ccee51d7929f279eb4dc82fe591b2d) Thanks [@vicb](https://github.com/vicb)! - fix: use a hash of the composable cache key as storage key

  The `"use cache"` handler now stores entries in the incremental cache and the tag cache under the sha256 of the key provided by Next.js instead of the raw key, so that every storage backend gets a fixed format key.

  Existing `"use cache"` entries are not read after the upgrade and will be regenerated on first access.

- [#1340](https://github.com/opennextjs/opennextjs-aws/pull/1340) [`9307c09`](https://github.com/opennextjs/opennextjs-aws/commit/9307c095f3ac6fdc47b7f5a81dab22be79423667) Thanks [@vicb](https://github.com/vicb)! - chore: bump Next.js dependencies

  Bump Next.js dependencies following [the security release on Nov 3](https://nextjs.org/blog/november-2026-security-release)

  - Next.js 15.5.29 and 16.4.5

- [#1342](https://github.com/opennextjs/opennextjs-aws/pull/1342) [`7bb7b9c`](https://github.com/opennextjs/opennextjs-aws/commit/7bb7b9c8d49d60f7d74fbbe29d1505c15f7948cb) Thanks [@vicb](https://github.com/vicb)! - fix: do not relay the client `x-forwarded-host` to external rewrite upstreams

  Like Next.js, the `node` and `fetch` external request proxies now set `x-forwarded-host` to the host of the incoming request instead of forwarding the value sent by the client.

- [#1342](https://github.com/opennextjs/opennextjs-aws/pull/1342) [`ee0247f`](https://github.com/opennextjs/opennextjs-aws/commit/ee0247f688e886fe72ef515fd9902d79ea08311f) Thanks [@vicb](https://github.com/vicb)! - fix: do not forward stale framing headers to the Node.js response

  The `node` and `express-dev` wrappers no longer trust the `content-length` and `transfer-encoding` headers set by the app:

  - `transfer-encoding` is always removed, Node.js picks the transfer coding.
  - A `content-length` that is not a valid length (e.g. `abc`, `-1`, `4, 4`) is removed.
  - `content-length` is kept for HEAD requests and 304 responses.
  - Otherwise `content-length` is only kept when the body has exactly the declared length. The body is buffered (up to 10 MB) until this is known. When the length doesn't match, or is larger than 10 MB, `content-length` is removed and Node.js frames the body itself (e.g. chunked on HTTP/1.1).

  Responses without a `content-length` (e.g. streamed pages) are still streamed. Responses with a `content-length` up to 10 MB are now sent once the whole body is received, so a slow body with a declared length (e.g. a `fetch()` response returned by a middleware) no longer streams. CloudFront only compresses responses with a `content-length`, so it keeps compressing those.

- [#1342](https://github.com/opennextjs/opennextjs-aws/pull/1342) [`b353f1d`](https://github.com/opennextjs/opennextjs-aws/commit/b353f1d1f6512f2bfcc9915f359d1475fc81c77c) Thanks [@vicb](https://github.com/vicb)! - fix: do not route requests with dynamic segment placeholder values

  Requests binding a dynamic segment of an App Router page to its own placeholder (e.g. `[slug]` for `app/[slug]/page.tsx`, `[...slug]` or `[[...slug]]` for catch-all segments) are routed to the 404 page. Next.js versions before 16.4.5 treat such values as unresolved params.

- [#1342](https://github.com/opennextjs/opennextjs-aws/pull/1342) [`90c2c4c`](https://github.com/opennextjs/opennextjs-aws/commit/90c2c4cac05d9d879b563084b7bbf8e85847f31c) Thanks [@vicb](https://github.com/vicb)! - fix: do not expose the internal `x-middleware-set-cookie` header on the response.

- [#1342](https://github.com/opennextjs/opennextjs-aws/pull/1342) [`3b482a1`](https://github.com/opennextjs/opennextjs-aws/commit/3b482a12a0b581fa70426fd14c647503a89024ec) Thanks [@vicb](https://github.com/vicb)! - fix: apply the trailing slash redirect to API routes

  Like Next.js, `/api/*` paths are now redirected to their canonical form (with or without a trailing slash, depending on `trailingSlash`) before the middleware runs.
  Previously the middleware could see a non-canonical pathname, e.g. `/api/admin/`, and checks comparing the exact pathname could be bypassed.

  The `__nextDataReq` query parameter no longer prevents the trailing slash redirect. Like Next.js, only `/_next/data` requests are not redirected.

  Behavior change: requests to a non-canonical `/api/*` path (e.g. `/api/webhook/` with the default `trailingSlash: false`) now receive a `308` redirect instead of reaching the route. Clients that don't follow redirects, such as some webhook senders, must use the canonical URL.

## 4.1.14

### Patch Changes

- [#1208](https://github.com/opennextjs/opennextjs-aws/pull/1208) [`ae169c5`](https://github.com/opennextjs/opennextjs-aws/commit/ae169c5ae68536be093adf9d9913ff69de9cf14c) Thanks [@yuanzhixiang](https://github.com/yuanzhixiang)! - fix: respect `buildOutputPath` when detecting the Next.js bundler (webpack or turbopack)

  Setting `buildOutputPath` to a value other than `.` could fail the build with `Unable to determine Next.js runtime (webpack or turbopack)`.

- [#1328](https://github.com/opennextjs/opennextjs-aws/pull/1328) [`52cc971`](https://github.com/opennextjs/opennextjs-aws/commit/52cc97130fd2a5226c1a11bfec8278d8ce956423) Thanks [@cpruijsen](https://github.com/cpruijsen)! - fix: pass `--cpu` instead of `--arch` and drop `--target` when installing function dependencies

  npm 12 rejects (npm 11 warns) the `--arch` and `--target` flags, so the install failed and, because the error was only logged, the image optimization function deployed without `sharp`. npm filters platform-specific optional dependencies (sharp's `@img/*` packages) by `--cpu`, so `arch` is now passed as `--cpu`. `InstallOptions.nodeVersion` is kept but deprecated and no longer passed to npm.

- [#1308](https://github.com/opennextjs/opennextjs-aws/pull/1308) [`2db5768`](https://github.com/opennextjs/opennextjs-aws/commit/2db576848db9ae5394f0a00603a909a1ac66f520) Thanks [@vicb](https://github.com/vicb)! - feat: support native CDN tag invalidation

  Allow CDN invalidation overrides to invalidate the original cache tags directly while preserving path invalidation as the fallback for existing handlers.

- [#1317](https://github.com/opennextjs/opennextjs-aws/pull/1317) [`b558c35`](https://github.com/opennextjs/opennextjs-aws/commit/b558c3568803aee8a1cbbb72262f0ce5bf5b1e10) Thanks [@alexdupre](https://github.com/alexdupre)! - fix: report the lifetime of a cache entry to Next.js

  A page rendered on demand by a dynamic route was reported as stale one second after it was written by any instance that did not render it. The `expire` passed by Next.js is now stored with the entry, and `get` reports both `revalidate` and `expire`.

- [#1333](https://github.com/opennextjs/opennextjs-aws/pull/1333) [`b9334d8`](https://github.com/opennextjs/opennextjs-aws/commit/b9334d821b6ffa8f287d8e1270f4d82fe3baac3a) Thanks [@vicb](https://github.com/vicb)! - fix: use the right build id when `deploymentId` is set

  Since Next 16.2, `.next/BUILD_ID` is a constant when `deploymentId` is set without `generateBuildId`.

  - The build-time tag cache seed and fetch cache now use the Open Next build id, so `revalidateTag`/`revalidatePath` work for prerendered entries.
  - On Next >= 16.2, the image optimization static ETag now changes on every deployment.
  - The CloudFront invalidation of `/_next/data/` URLs now uses the Next build id, which is the one in the URLs.
  - An empty `deploymentId` now falls back to the build id instead of producing un-prefixed cache keys.

- [#1310](https://github.com/opennextjs/opennextjs-aws/pull/1310) [`3968ee4`](https://github.com/opennextjs/opennextjs-aws/commit/3968ee4460bdb5f632936f99c7296d2a802384b0) Thanks [@vicb](https://github.com/vicb)! - fix: support `res.revalidate()` in Pages Router API routes on Next 15.4+

  `res.revalidate()` used to throw `Invariant: missing internal router-server-methods this is an internal bug`.

  Pages served by the same function are now revalidated in-process (as with `next start`) and then invalidated in the CDN. Pages served by another split function are revalidated with a `HEAD` request that only forwards the revalidation headers.

- [#1331](https://github.com/opennextjs/opennextjs-aws/pull/1331) [`80215a4`](https://github.com/opennextjs/opennextjs-aws/commit/80215a4de2537f383b8af5186159cf6e70094cb3) Thanks [@vicb](https://github.com/vicb)! - fix: serve entries marked stale by `revalidateTag(tag, "max")` with stale-while-revalidate

  On Next.js 16.4+, a stale entry with `revalidate: false` was served as a hit until its tag expired, and a stale prerendered entry was revalidated in the foreground.

## 4.1.13

### Patch Changes

- [#1323](https://github.com/opennextjs/opennextjs-aws/pull/1323) [`d51c9c2`](https://github.com/opennextjs/opennextjs-aws/commit/d51c9c226ad14f24a3cf36f924473e06d3d8bc3e) Thanks [@jadenv](https://github.com/jadenv)! - fix: honor `BROTLI_QUALITY` in the `aws-lambda-streaming` wrapper and default it to 6

  The streaming wrapper compressed every Brotli response at quality 11, which costs an order of magnitude more CPU than quality 6 for a few percent smaller output and delays the first byte of every response. The `aws-lambda-compressed` wrapper meant to default to 6 but used quality 0 when `BROTLI_QUALITY` was unset (`Number(undefined) ?? 6` is `NaN`).

## 4.1.12

### Patch Changes

- [#1319](https://github.com/opennextjs/opennextjs-aws/pull/1319) [`b7b2123`](https://github.com/opennextjs/opennextjs-aws/commit/b7b21237498fd743d733a960d59e9dbda1cd84d6) Thanks [@muhammadrizkirijalags](https://github.com/muhammadrizkirijalags)! - fix(cli): honor --dangerously-use-unsupported-next-version when passed as standalone

- [#1321](https://github.com/opennextjs/opennextjs-aws/pull/1321) [`6e0c1f9`](https://github.com/opennextjs/opennextjs-aws/commit/6e0c1f905b7c935e04c9fe98342de99e02ca6062) Thanks [@vicb](https://github.com/vicb)! - fix: keep supporting a Next.js major version until the second next major is released

  Next.js 15 is no longer reported as unsupported 2 years after its release while Next.js 17 has not been released yet.

## 4.1.11

### Patch Changes

- [#1285](https://github.com/opennextjs/opennextjs-aws/pull/1285) [`a4ab628`](https://github.com/opennextjs/opennextjs-aws/commit/a4ab62880bdba76040e04e38219b08f295c2b3d2) Thanks [@conico974](https://github.com/conico974)! - Allow up to six rendering attempts when falling through `fallback: false` routes, matching the Next.js router server (since Next.js 13.4.13). A sixth matching route candidate previously returned a 500.

- [#1304](https://github.com/opennextjs/opennextjs-aws/pull/1304) [`b3c121d`](https://github.com/opennextjs/opennextjs-aws/commit/b3c121d5fa7e10606396601a3335082e335a4ef3) Thanks [@mathurshubham](https://github.com/mathurshubham)! - fix: keep the runtime alive until fetch cache entries are written on Next.js 15.4+

- [#1312](https://github.com/opennextjs/opennextjs-aws/pull/1312) [`c7c6d35`](https://github.com/opennextjs/opennextjs-aws/commit/c7c6d3546c1f375062b8836dbb6bffc26e4dfdff) Thanks [@vicb](https://github.com/vicb)! - chore: bump Next.js dependencies

  Bump Next.js dependencies following [the security update on Oct 14](https://nextjs.org/blog/nextjs-security-update-october-14-2026)

  - Next.js 15.5.28 and 16.4.1
  - react and react-dom to 19.3.1
  - sharp to 0.35.5

- [#1285](https://github.com/opennextjs/opennextjs-aws/pull/1285) [`a4ab628`](https://github.com/opennextjs/opennextjs-aws/commit/a4ab62880bdba76040e04e38219b08f295c2b3d2) Thanks [@conico974](https://github.com/conico974)! - Fix pages with `fallback: false` returning a 404 instead of falling through to a less specific dynamic route on Next.js 16.4.

  Preserve existing fallback routing and parameter-decoding behavior on Next.js versions before 16.4.

  Select the canonical App Page entry for fallback routes with parallel slots or route groups on Next.js 16.4+.

  Return a 400 instead of a 500 when decoding the selected fallback route's parameters fails on Next.js 16.4+, matching Next.js's bad-request handling.

## 4.1.10

### Patch Changes

- [`f30d0f2`](https://github.com/opennextjs/opennextjs-aws/commit/f30d0f2e926f5c7dacebabd937dc6022008145f1) Thanks [@Nicolapps](https://github.com/Nicolapps)! - fix: request headers deleted by the middleware are no longer forwarded

## 4.1.9

### Patch Changes

- [#1298](https://github.com/opennextjs/opennextjs-aws/pull/1298) [`0d40bcd`](https://github.com/opennextjs/opennextjs-aws/commit/0d40bcd5a422e1adda689fc44ec884835cd9eae1) Thanks [@Adnan-Husayn](https://github.com/Adnan-Husayn)! - Apply every matching `beforeFiles` rewrite in order so Next.js-generated
  interception rewrites can run after user-defined rewrites. Preserve unused
  source parameters in the rewritten query for subsequent rewrite conditions,
  while keeping redirect query behavior unchanged.

- [#1290](https://github.com/opennextjs/opennextjs-aws/pull/1290) [`6f6e6db`](https://github.com/opennextjs/opennextjs-aws/commit/6f6e6db5fa21eda13ece3bdfa1da5fed69d75582) Thanks [@Adnan-Husayn](https://github.com/Adnan-Husayn)! - perf: compile the routing matcher regular expressions only once

- [#1287](https://github.com/opennextjs/opennextjs-aws/pull/1287) [`e18127e`](https://github.com/opennextjs/opennextjs-aws/commit/e18127e366588d8f5c8cdac103b19d6e9a0f3e76) Thanks [@vicb](https://github.com/vicb)! - fix: percent-encode query values when rebuilding the query string, so values containing "&", "=", "+" or "%" reach Next.js intact

- [#1297](https://github.com/opennextjs/opennextjs-aws/pull/1297) [`6fc4919`](https://github.com/opennextjs/opennextjs-aws/commit/6fc4919160fa102472bc6ca54a524eef79a8b5f4) Thanks [@Adnan-Husayn](https://github.com/Adnan-Husayn)! - fix: do not fail the build when `optimizeCss` is enabled and no CSS file is emitted

- [#1284](https://github.com/opennextjs/opennextjs-aws/pull/1284) [`0152a70`](https://github.com/opennextjs/opennextjs-aws/commit/0152a708eef3dff2966b210fec3ea8bbbae7c7f8) Thanks [@vicb](https://github.com/vicb)! - fix: align route condition handling with Next.js

  - Compile empty optional catch-all parameters in redirect and rewrite destinations.
  - Interpolate route condition parameters in configured response headers.
  - Allow matched destination parameters to contain values outside a single path segment.
  - Fix `has` condition matching to follow Next.js semantics.
  - Normalize host condition captures and expose implicit host parameters.
  - Preserve separators for repeated parameters in rewrite destination queries.
  - Expose value-less route condition values as destination parameters.
  - Prevent missing route conditions from overwriting destination parameters.
  - Match and capture repeated query conditions using their final value.

- [#1300](https://github.com/opennextjs/opennextjs-aws/pull/1300) [`f4d8b70`](https://github.com/opennextjs/opennextjs-aws/commit/f4d8b7048633d66ef2078830dcee0d21d6e762db) Thanks [@vicb](https://github.com/vicb)! - fix: retain FETCH cache writes created during Server Action Flight rendering

## 4.1.8

### Patch Changes

- [#1267](https://github.com/opennextjs/opennextjs-aws/pull/1267) [`dbca6afdf20b8967dcb5053a62bfd652e6cf2762`](https://github.com/opennextjs/opennextjs-aws/commit/dbca6afdf20b8967dcb5053a62bfd652e6cf2762) Thanks [@conico974](https://github.com/conico974)! - Await background work registered while a detached promise runner is draining.

- [#1267](https://github.com/opennextjs/opennextjs-aws/pull/1267) [`dbca6afdf20b8967dcb5053a62bfd652e6cf2762`](https://github.com/opennextjs/opennextjs-aws/commit/dbca6afdf20b8967dcb5053a62bfd652e6cf2762) Thanks [@conico974](https://github.com/conico974)! - Apply `patchBackgroundRevalidation` to the compiled Next.js runtimes

  Since Next 15.5 the route modules use their own `ResponseCache`, inlined and minified in `next/dist/compiled/next-server/*.runtime.prod.js`. The patch only targeted `server/response-cache/index.js` and matched the unminified `context.isPrefetch`, so these copies were left untouched and stale requests still triggered an in-process regeneration instead of only going through the revalidation queue.

  Minified identifiers containing `$` are also supported.

## 4.1.7

### Patch Changes

- [#1268](https://github.com/opennextjs/opennextjs-aws/pull/1268) [`dd902fda0324ccf0bc4dd58e96fd0728501b86e2`](https://github.com/opennextjs/opennextjs-aws/commit/dd902fda0324ccf0bc4dd58e96fd0728501b86e2) Thanks [@rishabhvenu](https://github.com/rishabhvenu)! - Resolve the request store each time the `@next/request-context` getter is called, instead of capturing the store of the request that last published it

- [#1270](https://github.com/opennextjs/opennextjs-aws/pull/1270) [`ebfd9b9d1f8d34412b236daa4a6e39caa56653ee`](https://github.com/opennextjs/opennextjs-aws/commit/ebfd9b9d1f8d34412b236daa4a6e39caa56653ee) Thanks [@conico974](https://github.com/conico974)! - fix(cache): support scoped response cache keys in fixed Next.js releases

  Next.js 15.5.27 and 16.3.8 scope response cache keys by their source route: `/route-cache/<kind>/<sha256(sourceRoute)>/$<pathname>`. OpenNext preserves emitted build keys, selects the matching owner before cache interception, and maps scoped keys back to the correct public route during CDN invalidation.

- [#1265](https://github.com/opennextjs/opennextjs-aws/pull/1265) [`49401b402bbbe41aa7f74e80b452f47fa7c88ce0`](https://github.com/opennextjs/opennextjs-aws/commit/49401b402bbbe41aa7f74e80b452f47fa7c88ce0) Thanks [@Anurag-Bharati](https://github.com/Anurag-Bharati)! - Only serve cached responses for GET and HEAD requests in the cache interceptor

  A progressively enhanced form (`<form action={serverAction}>`, or one wired through `useActionState`) submitted before hydration or with JavaScript disabled is a plain `multipart/form-data` POST whose action id travels in the body, not in the `next-action` header. With `enableCacheInterception` on, the interceptor answered it with the cached page, so the server action never ran and the submission was lost. Requests other than GET and HEAD now reach `NextServer`, matching Next.js, which never serves a possible server action from the cache.

- [`5ba9354a36d92270c734390950e2ad39dc2ac4e4`](https://github.com/opennextjs/opennextjs-aws/commit/5ba9354a36d92270c734390950e2ad39dc2ac4e4) Thanks [@vicb](https://github.com/vicb)! - Fix external rewrites to destinations with a literal numeric port

## 4.1.6

### Patch Changes

- [#1259](https://github.com/opennextjs/opennextjs-aws/pull/1259) [`7168bfc1d3852d0884ec1ba7aa73d8d2f96b76a8`](https://github.com/opennextjs/opennextjs-aws/commit/7168bfc1d3852d0884ec1ba7aa73d8d2f96b76a8) Thanks [@nicholas-c](https://github.com/nicholas-c)! - Make the SQS revalidation queue non-blocking via `waitUntil`

  The `sqs` and `sqs-lite` queue overrides awaited the SQS `SendMessage` on the request path, so enqueuing a stale-page revalidation held up the response until SQS acknowledged. When a `waitUntil` is available on the request store, the send is now handed to it and `send` returns immediately, so the SQS round trip runs after the body is flushed. Without a `waitUntil` (edge, or a wrapper that does not provide one) it still awaits inline, so behaviour is unchanged there.

- [#1258](https://github.com/opennextjs/opennextjs-aws/pull/1258) [`8faf3cee26a14435486c2bc828f2d7c7371fe1dd`](https://github.com/opennextjs/opennextjs-aws/commit/8faf3cee26a14435486c2bc828f2d7c7371fe1dd) Thanks [@nicholas-c](https://github.com/nicholas-c)! - Provide `waitUntil` from the AWS streaming wrappers

  The `aws-apigw-streaming` and `aws-lambda-streaming` wrappers now pass a `waitUntil` to the request handler, backed by a set of pending promises awaited before the response stream closes. Previously only the Cloudflare wrappers provided `waitUntil`, so on AWS deferred work scheduled after the response body was sent (background revalidation, cache write-through) was not guaranteed to complete, and the `withWaitUntil` route preloading behaviour silently fell back to `none`. Both are now supported on AWS.

- [#1257](https://github.com/opennextjs/opennextjs-aws/pull/1257) [`37abe01ce4d176c71483694a5989cf9b07baae7f`](https://github.com/opennextjs/opennextjs-aws/commit/37abe01ce4d176c71483694a5989cf9b07baae7f) Thanks [@nicholas-c](https://github.com/nicholas-c)! - Register the composable cache handler at the top-level `cacheHandlers` config key for Next.js 16

  Next.js 16 promoted `cacheHandlers` out of `experimental` to a top-level config key. At runtime `loadCustomCacheHandlers` reads `nextConfig.cacheHandlers`, so the handler OpenNext injected only under `experimental.cacheHandlers` was ignored on Next >= 16 — the composable (`use cache`) path fell back to Next's in-memory default handler and never reached the configured incremental cache override, so composable entries were never persisted. The handler is now registered at the top level as well (the `experimental` copy is kept for older Next versions).

- [#1249](https://github.com/opennextjs/opennextjs-aws/pull/1249) [`36175702119d1786f2763e6d6cb347788da34c02`](https://github.com/opennextjs/opennextjs-aws/commit/36175702119d1786f2763e6d6cb347788da34c02) Thanks [@km-tr](https://github.com/km-tr)! - fix: defer incremental cache writes so they do not block the response

  `Cache.set` awaited the store write and the tag update, so both landed in the TTFB. Next.js
  awaits `incrementalCache.set` in `response-cache/index.js` while it produces the response and
  does not use the returned value.

  The write is now registered on the request's pending promise runner, which hands it to
  `waitUntil` when the wrapper provides one and awaits it before the handler returns otherwise.
  `FETCH` entries keep being awaited: Next.js writes them from a detached chain of its own, and
  that chain keeps the entry alive only while `set` does not return before it is stored.

  Errors are still caught and logged, and the tag update still runs after the entry is written.

- [#1211](https://github.com/opennextjs/opennextjs-aws/pull/1211) [`3ddc7014e89b8674135c1cc1ae30c828869cfdac`](https://github.com/opennextjs/opennextjs-aws/commit/3ddc7014e89b8674135c1cc1ae30c828869cfdac) Thanks [@ntltd](https://github.com/ntltd)! - Fix `patchBackgroundRevalidation` silently no-opping on Next.js 16

  The patch's ast-grep rule matched the unary expression `!cachedResponse.isStale`,
  but Next.js 16.0.0 renamed that local to `previousIncrementalCacheEntry`. The rule
  matched nothing, so `commitEdits([])` returned the source unchanged and the patch
  was skipped on every Next.js 16 build — while still being reported as applied in
  the `OPEN_NEXT_DEBUG` output, since the log line is emitted before the edit is
  attempted.

  The rule now matches `!$ENTRY.isStale` instead of hardcoding the identifier, which
  keeps working on Next.js 14 and 15 and fixes 16. The existing unit test used a
  frozen pre-16 snippet as its fixture, so it kept passing throughout; a Next 16
  fixture has been added alongside it, plus an assertion that the outer
  `isStale !== -1` guard introduced in 16 is not matched by mistake.

- [#1248](https://github.com/opennextjs/opennextjs-aws/pull/1248) [`cdad3e6c9dd98813136793429bd0acea3a444595`](https://github.com/opennextjs/opennextjs-aws/commit/cdad3e6c9dd98813136793429bd0acea3a444595) Thanks [@conico974](https://github.com/conico974)! - fix: serve segment prefetches from the cache interceptor on Next 16

  The segment response branch was gated on `!NextConfig.experimental.prefetchInlining`.
  Next normalizes every truthy `prefetchInlining` into `{ maxSize, maxBundleSize }` and
  enables it by default since 16.2, so the negation was always `false` and the branch was
  unreachable: every `Next-Router-Segment-Prefetch` request was answered with the full page
  payload. The router never recorded the prefetch as satisfied and re-requested it
  indefinitely.

  The gate is gone. Inlining only changes _which_ segments the build emits - an emitted
  segment then being a bundle that already holds its inlined ancestors - and `segmentData`
  holds exactly those, which is exactly the set the router asks for. When the entry holds
  segments but not the requested one, the interceptor now falls back to the server, which
  answers with the empty 404 Next would, instead of a payload of a different shape.

  Also fixed in the same expression: the header was template stringified, so a missing one
  became the literal `"undefined"` and the `Boolean()` guard was always true; and membership
  was tested with `in`, which matches inherited keys, so a
  `next-router-segment-prefetch: constructor` request resolved to a function off
  `Object.prototype`. `prefetchInlining` is now typed as
  `boolean | { maxSize: number; maxBundleSize: number }` to match what Next emits.

- [#1248](https://github.com/opennextjs/opennextjs-aws/pull/1248) [`cdad3e6c9dd98813136793429bd0acea3a444595`](https://github.com/opennextjs/opennextjs-aws/commit/cdad3e6c9dd98813136793429bd0acea3a444595) Thanks [@conico974](https://github.com/conico974)! - fix: read and write local fetch cache entries in the build's `__fetch` namespace

  The `fs-dev` incremental cache now honors the cache type, so local ISR reuses
  build-time fetch and `unstable_cache` data instead of treating those entries as
  misses. Fetch entries no longer share file paths with page and route entries.

- [#1251](https://github.com/opennextjs/opennextjs-aws/pull/1251) [`ef36ff876cbc42aea9955ba36fe91d4a7aac97c6`](https://github.com/opennextjs/opennextjs-aws/commit/ef36ff876cbc42aea9955ba36fe91d4a7aac97c6) Thanks [@vicb](https://github.com/vicb)! - Bump minimum Next.js dependencies to 15.5.26 and 16.3.6

## 4.1.5

### Patch Changes

- [#1245](https://github.com/opennextjs/opennextjs-aws/pull/1245) [`f18de4d5a3f7b7b9317a65d512c65004e471a505`](https://github.com/opennextjs/opennextjs-aws/commit/f18de4d5a3f7b7b9317a65d512c65004e471a505) Thanks [@isaacrowntree](https://github.com/isaacrowntree)! - fix: scope the composable cache's pending writes to the request, not the isolate

  The map of in-flight `'use cache'` writes was module-scoped. On a runtime that serves many concurrent requests from one isolate (e.g. Cloudflare Workers) a pending write promise from one request could be handed to another; if the first request's context was torn down before the write settled, the second hung and the key stayed poisoned for the life of the isolate. The map now lives in the per-request `RequestCache`.

- [#1219](https://github.com/opennextjs/opennextjs-aws/pull/1219) [`4246f9ed94e3f5c7d154115d812a196aa970fa8e`](https://github.com/opennextjs/opennextjs-aws/commit/4246f9ed94e3f5c7d154115d812a196aa970fa8e) Thanks [@wxxw1xwwx-beep](https://github.com/wxxw1xwwx-beep)! - Pass `process.env` explicitly when spawning the Next.js build

  `setStandaloneBuildMode` communicates with the Next.js build by mutating
  `process.env` (`NEXT_PRIVATE_STANDALONE`, `NEXT_PRIVATE_OUTPUT_TRACE_ROOT`)
  immediately before `buildNextjsApp` spawns it. Node forwards those mutations to
  the child process by default, but Bun builds the child environment from a
  snapshot taken at startup unless `env` is passed explicitly, so the build never
  enters standalone mode. The failure surfaces much later in `createCacheAssets`
  as `ENOENT ... .next/standalone/.next/server/pages-manifest.json`, which gives
  no hint of the real cause. Passing `env: process.env` makes both runtimes
  behave the same.

- [#1244](https://github.com/opennextjs/opennextjs-aws/pull/1244) [`b9aabb903281eab8363ddf6c3e505caef1bb16b7`](https://github.com/opennextjs/opennextjs-aws/commit/b9aabb903281eab8363ddf6c3e505caef1bb16b7) Thanks [@cpruijsen](https://github.com/cpruijsen)! - fix: quote cache interceptor ETag values so they are valid HTTP entity-tags

- [#1240](https://github.com/opennextjs/opennextjs-aws/pull/1240) [`66111316c08d81ff390d67a307bde9ca40d04ae7`](https://github.com/opennextjs/opennextjs-aws/commit/66111316c08d81ff390d67a307bde9ca40d04ae7) Thanks [@conico974](https://github.com/conico974)! - fix: split the compound `set-cookie` header set by `cookies()` in the middleware

## 4.1.4

### Patch Changes

- [#1234](https://github.com/opennextjs/opennextjs-aws/pull/1234) [`ff83cbe`](https://github.com/opennextjs/opennextjs-aws/commit/ff83cbef2577209e8d00ee0bcea559288c9d9fe5) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(e2e): AVIF was renabled for optimization in Next 16.3.4

## 4.1.3

### Patch Changes

- [#1231](https://github.com/opennextjs/opennextjs-aws/pull/1231) [`a4dbe4d6702b3b4a99a7548f6268155c55ed7e35`](https://github.com/opennextjs/opennextjs-aws/commit/a4dbe4d6702b3b4a99a7548f6268155c55ed7e35) Thanks [@conico974](https://github.com/conico974)! - Improve status code handling in cacheInterceptor

- [#1191](https://github.com/opennextjs/opennextjs-aws/pull/1191) [`1d90a751868410575a141409bff7e2d713297b58`](https://github.com/opennextjs/opennextjs-aws/commit/1d90a751868410575a141409bff7e2d713297b58) Thanks [@jdnurmi](https://github.com/jdnurmi)! - fix: use getSetCookie() to preserve multiple Set-Cookie headers in middleware

## 4.1.2

### Patch Changes

- [#1227](https://github.com/opennextjs/opennextjs-aws/pull/1227) [`dd6ea23dfdc84c54c7d27950794faf67b4d930f1`](https://github.com/opennextjs/opennextjs-aws/commit/dd6ea23dfdc84c54c7d27950794faf67b4d930f1) Thanks [@vicb](https://github.com/vicb)! - Stop the cache interceptor from serving cached 404 and 500 responses with a cacheable `cache-control`.

  `notFound()` results on ISR routes are written to the incremental cache by Next.js, and the interceptor served them with the entry's own `cache-control` — up to `s-maxage=31536000` for a route that declares no `revalidate`. A transient 404 could therefore be held at the CDN for a year. The interceptor now applies the same override the server path already applies in `OpenNextNodeResponse.fixHeadersForError`, which it was bypassing by returning a result directly. As on the server path, only 404 and 500 are overridden, and `OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS=true` opts out.

- [#1226](https://github.com/opennextjs/opennextjs-aws/pull/1226) [`78ca8fe40d80fbe950e8478fc3400d40614e195d`](https://github.com/opennextjs/opennextjs-aws/commit/78ca8fe40d80fbe950e8478fc3400d40614e195d) Thanks [@lcordier42](https://github.com/lcordier42)! - Forward `images.dangerouslyAllowLocalIP` to `fetchExternalImage` on Next.js 16 instead of hardcoding `false`, so external images served from hosts resolving to private IPs (e.g. an internal media proxy) can be optimized again when the user has explicitly opted out of the SSRF guard in their Next.js config.

## 4.1.1

### Patch Changes

- [#1209](https://github.com/opennextjs/opennextjs-aws/pull/1209) [`cff61c8c2279a4e8b5ad91f7ff1693fdf48e36ff`](https://github.com/opennextjs/opennextjs-aws/commit/cff61c8c2279a4e8b5ad91f7ff1693fdf48e36ff) Thanks [@cgcompassion](https://github.com/cgcompassion)! - Persist runtime cache tag associations for App Router `APP_PAGE` entries when using original-mode tag caches, including pages generated on demand and tags added after the build.

- [#1195](https://github.com/opennextjs/opennextjs-aws/pull/1195) [`eb04b808731abdab6ed5c8dd30f0eb3b17355336`](https://github.com/opennextjs/opennextjs-aws/commit/eb04b808731abdab6ed5c8dd30f0eb3b17355336) Thanks [@JiahaoZhu11](https://github.com/JiahaoZhu11)! - Fix `server/instrumentation.js does not exist` build failure on Next.js 16

  On Next.js 16 the standalone output no longer copies `server/instrumentation.js`
  into the standalone directory, but `copyTracedFiles` copies the instrumentation
  `.nft.json` trace and then asserts the `.js` file exists in the standalone dir,
  throwing `File server/instrumentation.js does not exist` during the server
  bundle. The instrumentation file is now copied from the build dir into the
  standalone dir (mirroring the existing `.nft.json` copy) so the assertion passes
  and the file ships in the bundle.

- [#1194](https://github.com/opennextjs/opennextjs-aws/pull/1194) [`d8b13fa5a885d0e31d3c9cc72040c2b66784e07f`](https://github.com/opennextjs/opennextjs-aws/commit/d8b13fa5a885d0e31d3c9cc72040c2b66784e07f) Thanks [@conico974](https://github.com/conico974)! - Fix for undefined rsc data in the cache

  A cache entry does not always hold every field: the build only stores `rsc` when it
  collected a `.rsc` or a `.prefetch.rsc` file, and only stores `html` when it collected an
  `.html` file. `CachedFile` claimed both were always present, so `Buffer.from(cacheData.rsc)`
  threw on such an entry and the cache handler turned that into a permanent miss.

  `rsc` and `html` are now optional and an entry that lacks the data needed to serve a
  request is reported as a miss instead of being served incomplete. The cache interceptor
  falls back to the server for those entries rather than serving an empty RSC payload, which
  a CDN could otherwise cache.

- [#1223](https://github.com/opennextjs/opennextjs-aws/pull/1223) [`a828810a5cb517d77cbe1b455f8b0b9d14a46610`](https://github.com/opennextjs/opennextjs-aws/commit/a828810a5cb517d77cbe1b455f8b0b9d14a46610) Thanks [@conico974](https://github.com/conico974)! - Update Next.js and sharp versions

- [#1207](https://github.com/opennextjs/opennextjs-aws/pull/1207) [`33422799811e281a0882f2be24264730ae68fff0`](https://github.com/opennextjs/opennextjs-aws/commit/33422799811e281a0882f2be24264730ae68fff0) Thanks [@conico974](https://github.com/conico974)! - Fix stale entries being revalidated in a blocking way on Next.js 16.3

  To flag a cache entry as stale, the incremental cache adapter reported a
  `lastModified` of `1` (i.e. right after the epoch) to Next.js. Starting with
  Next.js 16.3 the incremental cache also compares `lastModified + expire` to now
  and forces a blocking revalidation (`x-nextjs-cache: REVALIDATED`) when that is
  in the past, which an epoch based value always is. Stale entries were therefore
  never served while revalidating in the background.

  On Next.js 16.3 and above, stale entries now report a `lastModified` just past
  their revalidate window, so they stay inside their expire window and are served
  stale as intended. Earlier versions keep the previous behaviour.

- [#1220](https://github.com/opennextjs/opennextjs-aws/pull/1220) [`1824810351c9c56880a1e57c77235b04c0982108`](https://github.com/opennextjs/opennextjs-aws/commit/1824810351c9c56880a1e57c77235b04c0982108) Thanks [@vicb](https://github.com/vicb)! - fix `getgetUrlParts()` when the path name is empty (root)

## 4.1.0

### Minor Changes

- [#1181](https://github.com/opennextjs/opennextjs-aws/pull/1181) [`f4faa3bba504a21f827f057f2337951a08828ffd`](https://github.com/opennextjs/opennextjs-aws/commit/f4faa3bba504a21f827f057f2337951a08828ffd) Thanks [@osama-rizk](https://github.com/osama-rizk)! - Add `aws-apigw-streaming` wrapper for API Gateway response streaming

  A new built-in streaming wrapper for fronting the server function with an API Gateway REST API in `ResponseTransferMode: STREAM` (now [supported by AWS](https://aws.amazon.com/about-aws/whats-new/2025/11/api-gateway-response-streaming-rest-apis/)), rather than a Lambda Function URL. Unlike `aws-lambda-streaming`, it omits the Function-URL-only `application/vnd.awslambda.http-integration-response` content type and never compresses the body (API Gateway streaming does not support content encoding). Pairs with `aws-apigw-v1` (REST) or `aws-apigw-v2` (HTTP) converters.

### Patch Changes

- [#1199](https://github.com/opennextjs/opennextjs-aws/pull/1199) [`7d9ab24658b7c5d127bb154d75e595a155f1f22c`](https://github.com/opennextjs/opennextjs-aws/commit/7d9ab24658b7c5d127bb154d75e595a155f1f22c) Thanks [@james-elicx](https://github.com/james-elicx)! - Match middleware and its bundled route lookup against decoded pathname equivalents, while preserving the encoded request URL. Skip cache interception for malformed path encodings, in parity with Next.js, so percent-encoded routes cannot bypass middleware.

- [#1189](https://github.com/opennextjs/opennextjs-aws/pull/1189) [`8a2ebf2d83026493da1cd708222155f40ec373ed`](https://github.com/opennextjs/opennextjs-aws/commit/8a2ebf2d83026493da1cd708222155f40ec373ed) Thanks [@gaauwe](https://github.com/gaauwe)! - Fix cache interception for index routes by normalizing the route path to `/` while reading the generated cache asset from `/index`.

- [#1201](https://github.com/opennextjs/opennextjs-aws/pull/1201) [`cccae71279b20232d656096829553cff83cf446d`](https://github.com/opennextjs/opennextjs-aws/commit/cccae71279b20232d656096829553cff83cf446d) Thanks [@james-elicx](https://github.com/james-elicx)! - bump Next.js peer dep

## 4.0.3

### Patch Changes

- [#1171](https://github.com/opennextjs/opennextjs-aws/pull/1171) [`d9a217aab19759dac2a0c7c72b1d94b8bbed23fa`](https://github.com/opennextjs/opennextjs-aws/commit/d9a217aab19759dac2a0c7c72b1d94b8bbed23fa) Thanks [@troendheim](https://github.com/troendheim)! - fix: middleware rewrites breaking client-side navigation

- [#1169](https://github.com/opennextjs/opennextjs-aws/pull/1169) [`c09dcdb5139553fe134bb8b42fdc6245ee8eda3d`](https://github.com/opennextjs/opennextjs-aws/commit/c09dcdb5139553fe134bb8b42fdc6245ee8eda3d) Thanks [@nicholas-c](https://github.com/nicholas-c)! - Refactor image optimization replacement function to be more readable

## 4.0.2

### Patch Changes

- [#1162](https://github.com/opennextjs/opennextjs-aws/pull/1162) [`c327435e5c235762f9e5c25e146b8c0caeb97c61`](https://github.com/opennextjs/opennextjs-aws/commit/c327435e5c235762f9e5c25e146b8c0caeb97c61) Thanks [@nicholas-c](https://github.com/nicholas-c)! - Fix next 15.5.18 usage of fetchExternalImage

- [#1163](https://github.com/opennextjs/opennextjs-aws/pull/1163) [`95782abc809da6c87aa72795e3d2eaccee7973e1`](https://github.com/opennextjs/opennextjs-aws/commit/95782abc809da6c87aa72795e3d2eaccee7973e1) Thanks [@conico974](https://github.com/conico974)! - Bump minimum next dependencies

## 4.0.1

### Patch Changes

- [#1157](https://github.com/opennextjs/opennextjs-aws/pull/1157) [`db965fb3edc4785913546ee032ef60cd0da895ee`](https://github.com/opennextjs/opennextjs-aws/commit/db965fb3edc4785913546ee032ef60cd0da895ee) Thanks [@vicb](https://github.com/vicb)! - fix(cacheInterceptor): tighten the check for RSC header === "1"

- [#1158](https://github.com/opennextjs/opennextjs-aws/pull/1158) [`33673d298e0883bc8289e22e0188050b57abbfac`](https://github.com/opennextjs/opennextjs-aws/commit/33673d298e0883bc8289e22e0188050b57abbfac) Thanks [@conico974](https://github.com/conico974)! - fix: strip Next internal headers

- [#1158](https://github.com/opennextjs/opennextjs-aws/pull/1158) [`33673d298e0883bc8289e22e0188050b57abbfac`](https://github.com/opennextjs/opennextjs-aws/commit/33673d298e0883bc8289e22e0188050b57abbfac) Thanks [@conico974](https://github.com/conico974)! - fix: update trailing slash redirect condition

## 4.0.0

Note that 4.0.0 should really have been 3.10.5 as [#1155](https://github.com/opennextjs/opennextjs-aws/pull/1155) has no breaking changes.
It was released as a major due to an error during the release process.

### Major Changes

- [#1155](https://github.com/opennextjs/opennextjs-aws/pull/1155) [`da5004fa4ca21a35a380d138809e2fbca7a11aaa`](https://github.com/opennextjs/opennextjs-aws/commit/da5004fa4ca21a35a380d138809e2fbca7a11aaa) Thanks [@vicb](https://github.com/vicb)! - Bump react and next

## 3.10.4

### Patch Changes

- [#1149](https://github.com/opennextjs/opennextjs-aws/pull/1149) [`c5a29c7879d135ef5f5f859066a455aaf6d15a09`](https://github.com/opennextjs/opennextjs-aws/commit/c5a29c7879d135ef5f5f859066a455aaf6d15a09) Thanks [@vicb](https://github.com/vicb)! - fix(cache): use the Open Next Build Id for the cache assets folder

## 3.10.3

### Patch Changes

- [#1145](https://github.com/opennextjs/opennextjs-aws/pull/1145) [`1e19ae2f5427c56d882c6393a1cdd77c6a5a4a0f`](https://github.com/opennextjs/opennextjs-aws/commit/1e19ae2f5427c56d882c6393a1cdd77c6a5a4a0f) Thanks [@314systems](https://github.com/314systems)! - fix: exclude unsupported Next.js 16 releases from peer dependencies.

  The previous range allowed Next.js 16.0.0 through 16.2.2 without a peer dependency warning because `>=16.2.3` was already covered by `>=15.5.15`.

  The range now explicitly supports Next.js 15.5.15 and above in the 15.x line, and Next.js 16.2.3 and above in the 16.x line.

- [#1148](https://github.com/opennextjs/opennextjs-aws/pull/1148) [`4836a91e2e04b5e168b66c1f84c8679f777a913d`](https://github.com/opennextjs/opennextjs-aws/commit/4836a91e2e04b5e168b66c1f84c8679f777a913d) Thanks [@vicb](https://github.com/vicb)! - Define `globalThis.nextVersion` globally

  Before `globalThis.nextVersion` was defined in the cache handler only and then not accessible from the OpenNext config.

## 3.10.2

### Patch Changes

- [#1142](https://github.com/opennextjs/opennextjs-aws/pull/1142) [`d7286a305477f7c967ae9c34ff9d2c63ee782dc0`](https://github.com/opennextjs/opennextjs-aws/commit/d7286a305477f7c967ae9c34ff9d2c63ee782dc0) Thanks [@conico974](https://github.com/conico974)! - Fix cache interceptor isStale handling for Next 16+
  Fix next mode tag cache not retrieving stale data properly

- [#1140](https://github.com/opennextjs/opennextjs-aws/pull/1140) [`ae93c945788ba2c92d8a2b74b537b5ba917aee72`](https://github.com/opennextjs/opennextjs-aws/commit/ae93c945788ba2c92d8a2b74b537b5ba917aee72) Thanks [@vicb](https://github.com/vicb)! - fix(ci): pin npm@11.5.1 to fix pre-release workflow

  `npm install -g npm@latest` fails on Node 22 with "Cannot find module 'promise-retry'".

- [#1139](https://github.com/opennextjs/opennextjs-aws/pull/1139) [`4bdfd292f985913f3298eb3f30a7790b877e0464`](https://github.com/opennextjs/opennextjs-aws/commit/4bdfd292f985913f3298eb3f30a7790b877e0464) Thanks [@vicb](https://github.com/vicb)! - `applyRule` does not require a `fix` field

- [#1144](https://github.com/opennextjs/opennextjs-aws/pull/1144) [`1b5a6595dd0226e4bedcf34f8c7a4b3f37621063`](https://github.com/opennextjs/opennextjs-aws/commit/1b5a6595dd0226e4bedcf34f8c7a4b3f37621063) Thanks [@conico974](https://github.com/conico974)! - Deprecate NEXT_BUILD_ID env variable, and replace it with OPEN_NEXT_BUILD_ID

## 3.10.1

### Patch Changes

- [#1137](https://github.com/opennextjs/opennextjs-aws/pull/1137) [`4db87785105bf1fe4fbb344ca76dd9ea83b084cd`](https://github.com/opennextjs/opennextjs-aws/commit/4db87785105bf1fe4fbb344ca76dd9ea83b084cd) Thanks [@vicb](https://github.com/vicb)! - fix for Next.js CVE-2026-23869

  See the [CVE-2026-23869 summary](https://vercel.com/changelog/summary-of-cve-2026-23869) for details.

  This CVE is fixed by bumping the minium Next.js release version to 15.5.15/16.2.3

## 3.10.0

### Minor Changes

- [#1122](https://github.com/opennextjs/opennextjs-aws/pull/1122) [`1a75cc712c56448f5d77abb810cf4af259802a28`](https://github.com/opennextjs/opennextjs-aws/commit/1a75cc712c56448f5d77abb810cf4af259802a28) Thanks [@conico974](https://github.com/conico974)! - Add support for SWR (stale-while-revalidate) in `revalidateTag`

  Introduces a new optional method `isStale` in the tag cache for both the original and the next modes. The implementation is mandatory for SWR to work.

  It also introduces a `RequestCache` utility that can be used to cache things scoped to a request (stored in the OpenNext internal AsyncLocalStorage context)

  ### BREAKING CHANGE

  `writeTags` for the tag cache signature has changed to `writeTags(tags: NextModeTagCacheWriteInput[]): Promise<void>` for Next mode, and `writeTags(tags: OriginalTagCacheWriteInput[]): Promise<void>` for the original mode.
  This is breaking only for custom tag cache implementations, if you are using the default one provided by OpenNext, you don't need to do anything.

  `globalThis.isNextAfter15` is no longer available in the cache.

### Patch Changes

- [#1121](https://github.com/opennextjs/opennextjs-aws/pull/1121) [`fad4632ef4278db0a040b3a3948d259c1cf43c05`](https://github.com/opennextjs/opennextjs-aws/commit/fad4632ef4278db0a040b3a3948d259c1cf43c05) Thanks [@ntltd](https://github.com/ntltd)! - Fix ISR revalidation to also accept valid Next.js non-200 status codes (307, 308 and 404)

- [#1135](https://github.com/opennextjs/opennextjs-aws/pull/1135) [`323448b83f6c292398338f9d6307c113d1246da9`](https://github.com/opennextjs/opennextjs-aws/commit/323448b83f6c292398338f9d6307c113d1246da9) Thanks [@ktKongTong](https://github.com/ktKongTong)! - fix: handle multiple same-name headers as array in fetch proxyExternalRequest

- [#1132](https://github.com/opennextjs/opennextjs-aws/pull/1132) [`8210035cc30720702a6052e22bbf9275ef54c636`](https://github.com/opennextjs/opennextjs-aws/commit/8210035cc30720702a6052e22bbf9275ef54c636) Thanks [@conico974](https://github.com/conico974)! - add support for prefetch inlining in the cache interceptor

- [#1117](https://github.com/opennextjs/opennextjs-aws/pull/1117) [`3a2b1b9497c531e9f07f66f7a140f152a9d8fc26`](https://github.com/opennextjs/opennextjs-aws/commit/3a2b1b9497c531e9f07f66f7a140f152a9d8fc26) Thanks [@clichedmoog](https://github.com/clichedmoog)! - Auto-filter non-Linux platform-specific native binaries (e.g. @swc/core-darwin-arm64) from Lambda bundles during traced files copy

- [#1118](https://github.com/opennextjs/opennextjs-aws/pull/1118) [`e49782af723ec97f1373e654a7e400e1ba3e827e`](https://github.com/opennextjs/opennextjs-aws/commit/e49782af723ec97f1373e654a7e400e1ba3e827e) Thanks [@tsurumeso](https://github.com/tsurumeso)! - Preserve query parameters during i18n redirects to a localized path

- [#1125](https://github.com/opennextjs/opennextjs-aws/pull/1125) [`92f1f300341321a820e60133eb9ee399b39fc5d1`](https://github.com/opennextjs/opennextjs-aws/commit/92f1f300341321a820e60133eb9ee399b39fc5d1) Thanks [@rikublock](https://github.com/rikublock)! - fix: dereference symlinks when copying public folder

## 3.9.16

### Patch Changes

- [#1107](https://github.com/opennextjs/opennextjs-aws/pull/1107) [`0344a7d8c7872e50186e4676748861082f7b85a8`](https://github.com/opennextjs/opennextjs-aws/commit/0344a7d8c7872e50186e4676748861082f7b85a8) Thanks [@conico974](https://github.com/conico974)! - Fix for setting PPR data

- [#1114](https://github.com/opennextjs/opennextjs-aws/pull/1114) [`88c2944775874145a541b25b0fffe2cae5c598cd`](https://github.com/opennextjs/opennextjs-aws/commit/88c2944775874145a541b25b0fffe2cae5c598cd) Thanks [@dario-piotrowicz](https://github.com/dario-piotrowicz)! - Fix `findNextConfig` returning the incorrect result and also expend the return result to be an object with both the path and a new flag indicating whether the file is in TypeScript or not

## 3.9.15

### Patch Changes

- [#1104](https://github.com/opennextjs/opennextjs-aws/pull/1104) [`5f3f7e78fc90f4fc8cddfab1bd51bef0908a6f07`](https://github.com/opennextjs/opennextjs-aws/commit/5f3f7e78fc90f4fc8cddfab1bd51bef0908a6f07) Thanks [@anonrig](https://github.com/anonrig)! - Fix EACCES errors when building with read-only node_modules

  Ensures copied files are writable after copying. This fixes build failures in environments like Bazel where node_modules files are read-only.

## 3.9.14

### Patch Changes

- [#1098](https://github.com/opennextjs/opennextjs-aws/pull/1098) [`43d31b798791de11f844eedec6c2e7943e92e2bb`](https://github.com/opennextjs/opennextjs-aws/commit/43d31b798791de11f844eedec6c2e7943e92e2bb) Thanks [@vicb](https://github.com/vicb)! - Empty `NextNodeServer#handleNextImageRequest` to avoid pulling unneeded deps

## 3.9.13

### Patch Changes

- [#1095](https://github.com/opennextjs/opennextjs-aws/pull/1095) [`9f6b673e0e5ac7804dd82c11b9adc30654043b6a`](https://github.com/opennextjs/opennextjs-aws/commit/9f6b673e0e5ac7804dd82c11b9adc30654043b6a) Thanks [@dario-piotrowicz](https://github.com/dario-piotrowicz)! - Implement new `findNextConfig` function to find the project's Next.js config file if present

- [#1094](https://github.com/opennextjs/opennextjs-aws/pull/1094) [`bb0bcea33832fa9663057181efb68daf467fe35f`](https://github.com/opennextjs/opennextjs-aws/commit/bb0bcea33832fa9663057181efb68daf467fe35f) Thanks [@vicb](https://github.com/vicb)! - Check for supported Next version

  The build will now error for unsupported Next version which may contain unpatched security vulnerabilities.
  You can bypass the check using the `--dangerously-use-unsupported-next-version` flag.

- [#1097](https://github.com/opennextjs/opennextjs-aws/pull/1097) [`44e67e4ba51b501dc95bc18711d61223f3eca9d8`](https://github.com/opennextjs/opennextjs-aws/commit/44e67e4ba51b501dc95bc18711d61223f3eca9d8) Thanks [@vicb](https://github.com/vicb)! - bump Next and React version for CVE-2026-23864

  See https://vercel.com/changelog/summary-of-cve-2026-23864

## 3.9.12

### Patch Changes

- [#1091](https://github.com/opennextjs/opennextjs-aws/pull/1091) [`2c47a92e097e31082420410d9c4034f94b229323`](https://github.com/opennextjs/opennextjs-aws/commit/2c47a92e097e31082420410d9c4034f94b229323) Thanks [@vicb](https://github.com/vicb)! - fix the detection of the runtime (webpack vs turbopack)

## 3.9.11

### Patch Changes

- [#1086](https://github.com/opennextjs/opennextjs-aws/pull/1086) [`0267ae9448533a14fcb1be1e2eeff0894b94db31`](https://github.com/opennextjs/opennextjs-aws/commit/0267ae9448533a14fcb1be1e2eeff0894b94db31) Thanks [@dario-piotrowicz](https://github.com/dario-piotrowicz)! - export the `findPackagerAndRoot` utility

- [#1087](https://github.com/opennextjs/opennextjs-aws/pull/1087) [`fdd53b5210d0066cb9e8993b4902b6ba54da427f`](https://github.com/opennextjs/opennextjs-aws/commit/fdd53b5210d0066cb9e8993b4902b6ba54da427f) Thanks [@vicb](https://github.com/vicb)! - fix: use the correct runtime (i.e. webpack or turbopack)

## 3.9.10

### Patch Changes

- [#1083](https://github.com/opennextjs/opennextjs-aws/pull/1083) [`6b54e8e5566cb5da246872ddd1fd5110035baf5a`](https://github.com/opennextjs/opennextjs-aws/commit/6b54e8e5566cb5da246872ddd1fd5110035baf5a) Thanks [@conico974](https://github.com/conico974)! - Include serverExternalPackages in required-server-files

## 3.9.9

### Patch Changes

- [#1077](https://github.com/opennextjs/opennextjs-aws/pull/1077) [`bedc1fededfdf9e94fd17cd7f4e0fdf51781296a`](https://github.com/opennextjs/opennextjs-aws/commit/bedc1fededfdf9e94fd17cd7f4e0fdf51781296a) Thanks [@james-elicx](https://github.com/james-elicx)! - fix: require.resolve throwing exception in next 16.1.0 config patch

- [#1081](https://github.com/opennextjs/opennextjs-aws/pull/1081) [`aecd707fe3a75c30475bcbf871235a30ed1e3c88`](https://github.com/opennextjs/opennextjs-aws/commit/aecd707fe3a75c30475bcbf871235a30ed1e3c88) Thanks [@vicb](https://github.com/vicb)! - fix: make sure the edge adapter loads a patched Next config

## 3.9.8

### Patch Changes

- [#1074](https://github.com/opennextjs/opennextjs-aws/pull/1074) [`1aa300d33601e2fe7b5a289988fa0a32d727d26a`](https://github.com/opennextjs/opennextjs-aws/commit/1aa300d33601e2fe7b5a289988fa0a32d727d26a) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(installDeps): Ensure symlinks are dereferenced on all Node versions

  Upstream issue in Node: https://github.com/nodejs/node/issues/59168

- [#1072](https://github.com/opennextjs/opennextjs-aws/pull/1072) [`35af007fc7ebc6c4adb755a32141a0508d881c2f`](https://github.com/opennextjs/opennextjs-aws/commit/35af007fc7ebc6c4adb755a32141a0508d881c2f) Thanks [@conico974](https://github.com/conico974)! - Fix for Next 16.1 config

## 3.9.7

### Patch Changes

- [#1064](https://github.com/opennextjs/opennextjs-aws/pull/1064) [`c76fd93b8c2c622ed682364a453c7275c5842b63`](https://github.com/opennextjs/opennextjs-aws/commit/c76fd93b8c2c622ed682364a453c7275c5842b63) Thanks [@vicb](https://github.com/vicb)! - bump react

- [#1070](https://github.com/opennextjs/opennextjs-aws/pull/1070) [`96997e34edcddfbbd547d18e7f9f037e2859f577`](https://github.com/opennextjs/opennextjs-aws/commit/96997e34edcddfbbd547d18e7f9f037e2859f577) Thanks [@vicb](https://github.com/vicb)! - Next 16 takes an array of tags in ComposableCacheHandler#getExpiration

## 3.9.6

### Patch Changes

- [#1062](https://github.com/opennextjs/opennextjs-aws/pull/1062) [`6feb26885c529ca87fe57d83a9f82a3e95410332`](https://github.com/opennextjs/opennextjs-aws/commit/6feb26885c529ca87fe57d83a9f82a3e95410332) Thanks [@vicb](https://github.com/vicb)! - fix for CVE-2025-67779

  See <https://nextjs.org/blog/security-update-2025-12-11>

## 3.9.5

### Patch Changes

- [#1061](https://github.com/opennextjs/opennextjs-aws/pull/1061) [`2fb99000aaca974c7847d7a53d1621e08b58b820`](https://github.com/opennextjs/opennextjs-aws/commit/2fb99000aaca974c7847d7a53d1621e08b58b820) Thanks [@vicb](https://github.com/vicb)! - Bump Next and React to fix vulnerabilities (CVE-2025-55184 and CVE-2025-55183)

  Note that Next 13 has been removed from the allowed peer Dependency range,
  because it is vulnerable under specific conditions.

  If possible we will check the conditions at build time and relax the peer dependency.

  See <https://react.dev/blog/2025/12/11/denial-of-service-and-source-code-exposure-in-react-server-components>
  See <https://nextjs.org/blog/security-update-2025-12-11>

- [#1055](https://github.com/opennextjs/opennextjs-aws/pull/1055) [`85128a5b7e68fc3ddd155eca5ade59a5c5b2a8b2`](https://github.com/opennextjs/opennextjs-aws/commit/85128a5b7e68fc3ddd155eca5ade59a5c5b2a8b2) Thanks [@guerra-eb](https://github.com/guerra-eb)! - fix: AWS ApiGW v1 (REST) converter incorrectly parses all query parameters as arrays

## 3.9.4

### Patch Changes

- [#1052](https://github.com/opennextjs/opennextjs-aws/pull/1052) [`2a9c7dd1db589061e8f1c94ac490c1c16b0c5fa0`](https://github.com/opennextjs/opennextjs-aws/commit/2a9c7dd1db589061e8f1c94ac490c1c16b0c5fa0) Thanks [@vicb](https://github.com/vicb)! - Update next peer dependency

## 3.9.3

### Patch Changes

- [#1050](https://github.com/opennextjs/opennextjs-aws/pull/1050) [`24a02a6626dad618dcad0a0ead3d2d3d00e45f46`](https://github.com/opennextjs/opennextjs-aws/commit/24a02a6626dad618dcad0a0ead3d2d3d00e45f46) Thanks [@vicb](https://github.com/vicb)! - Update next peer dependency

## 3.9.2

### Patch Changes

- [#1046](https://github.com/opennextjs/opennextjs-aws/pull/1046) [`c6bab5b43f88686c7675276c9caff426be84e74d`](https://github.com/opennextjs/opennextjs-aws/commit/c6bab5b43f88686c7675276c9caff426be84e74d) Thanks [@javascripter](https://github.com/javascripter)! - fix: Correct external URL detection in isExternal using proper URL parsing

  Replaces substring-based host matching with URL parsing to correctly determine whether a rewritten URL is external.
  This fixes an issue where NextResponse.rewrite() would treat certain external URLs as internal when their pathname contained the host as a substring, causing unexpected 404s during middleware rewrites.

- [#1048](https://github.com/opennextjs/opennextjs-aws/pull/1048) [`2689ad358ab25d9552d73b0bc9c3e5cd870e3550`](https://github.com/opennextjs/opennextjs-aws/commit/2689ad358ab25d9552d73b0bc9c3e5cd870e3550) Thanks [@vicb](https://github.com/vicb)! - bump Next.js

## 3.9.1

### Patch Changes

- [#1044](https://github.com/opennextjs/opennextjs-aws/pull/1044) [`5bb5fdba741ce378dc343271a636b0670c274111`](https://github.com/opennextjs/opennextjs-aws/commit/5bb5fdba741ce378dc343271a636b0670c274111) Thanks [@vicb](https://github.com/vicb)! - Make `NEXT_BUILD_ID` and `NEXT_PREVIEW_MODE_ID` always available on `process.env`

## 3.9.0

### Minor Changes

- [#1029](https://github.com/opennextjs/opennextjs-aws/pull/1029) [`89336e450b4572d5c5123cfc9408b74ffa15ad67`](https://github.com/opennextjs/opennextjs-aws/commit/89336e450b4572d5c5123cfc9408b74ffa15ad67) Thanks [@conico974](https://github.com/conico974)! - Add support for Next 16

### Patch Changes

- [#1036](https://github.com/opennextjs/opennextjs-aws/pull/1036) [`e821f512e010b58f783f7db5fc75c9b1971c29db`](https://github.com/opennextjs/opennextjs-aws/commit/e821f512e010b58f783f7db5fc75c9b1971c29db) Thanks [@conico974](https://github.com/conico974)! - Fix cache-control header set in middleware being overriden for ISR route

- [#1016](https://github.com/opennextjs/opennextjs-aws/pull/1016) [`499de6ab46851052e6da65f28d028967b47b8212`](https://github.com/opennextjs/opennextjs-aws/commit/499de6ab46851052e6da65f28d028967b47b8212) Thanks [@donnabelsey](https://github.com/donnabelsey)! - fix: Handle location header array with a single value without emitting warning

- [#1035](https://github.com/opennextjs/opennextjs-aws/pull/1035) [`78d2197add9dae91d75ae0cd28461799701a9e36`](https://github.com/opennextjs/opennextjs-aws/commit/78d2197add9dae91d75ae0cd28461799701a9e36) Thanks [@mhart](https://github.com/mhart)! - Improve error handling in Writable stream in cloudflare node converters

## 3.8.5

### Patch Changes

- [#1013](https://github.com/opennextjs/opennextjs-aws/pull/1013) [`3e0126a7999d4bfe5d26807de176ab2711ad649c`](https://github.com/opennextjs/opennextjs-aws/commit/3e0126a7999d4bfe5d26807de176ab2711ad649c) Thanks [@jasnell](https://github.com/jasnell)! - perf: avoid unnecessary buffer copy in internalWrite

## 3.8.4

### Patch Changes

- [#1011](https://github.com/opennextjs/opennextjs-aws/pull/1011) [`588946f3b23371851e52294c8f4b054e88b61bf8`](https://github.com/opennextjs/opennextjs-aws/commit/588946f3b23371851e52294c8f4b054e88b61bf8) Thanks [@vicb](https://github.com/vicb)! - fix(cloudflare): ignore errors when the stream is already closed

## 3.8.3

### Patch Changes

- [#1009](https://github.com/opennextjs/opennextjs-aws/pull/1009) [`e8f5e6671eff5ee855ef5caa20da36cfd275a9d6`](https://github.com/opennextjs/opennextjs-aws/commit/e8f5e6671eff5ee855ef5caa20da36cfd275a9d6) Thanks [@anonrig](https://github.com/anonrig)! - perf(OriginResolver): cache expensive compute

- [#1006](https://github.com/opennextjs/opennextjs-aws/pull/1006) [`7c452dd0366ac941b3d0d44c498816dbb7f84bba`](https://github.com/opennextjs/opennextjs-aws/commit/7c452dd0366ac941b3d0d44c498816dbb7f84bba) Thanks [@anonrig](https://github.com/anonrig)! - perf(converters): Improve performance

- [#1001](https://github.com/opennextjs/opennextjs-aws/pull/1001) [`8dd43ee07b75b102a47e1f9f62b005b5a0e54e7b`](https://github.com/opennextjs/opennextjs-aws/commit/8dd43ee07b75b102a47e1f9f62b005b5a0e54e7b) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Ensure dynamic routes are excluded in getStaticAPIRoutes

- [#1005](https://github.com/opennextjs/opennextjs-aws/pull/1005) [`a980447ed566b652cf942b428f4c986aab1a15a6`](https://github.com/opennextjs/opennextjs-aws/commit/a980447ed566b652cf942b428f4c986aab1a15a6) Thanks [@anonrig](https://github.com/anonrig)! - perf(cloudflare): optimize readable/writable piping

## 3.8.2

### Patch Changes

- [#999](https://github.com/opennextjs/opennextjs-aws/pull/999) [`549d6a73c6da5aed87ab397ac59ab90c300a3fbb`](https://github.com/opennextjs/opennextjs-aws/commit/549d6a73c6da5aed87ab397ac59ab90c300a3fbb) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Ensure os is prefixed in install deps

- [#996](https://github.com/opennextjs/opennextjs-aws/pull/996) [`5f3dc4b4967879c93ee8f7d7af378d1528e346aa`](https://github.com/opennextjs/opennextjs-aws/commit/5f3dc4b4967879c93ee8f7d7af378d1528e346aa) Thanks [@anonrig](https://github.com/anonrig)! - Reduces allocations and copies of streams

- [#985](https://github.com/opennextjs/opennextjs-aws/pull/985) [`9018704457345782c372d1390372e40b07c1f35c`](https://github.com/opennextjs/opennextjs-aws/commit/9018704457345782c372d1390372e40b07c1f35c) Thanks [@niklaswallerstedt](https://github.com/niklaswallerstedt)! - Update npm install command to use --os flag

## 3.8.1

### Patch Changes

- [#992](https://github.com/opennextjs/opennextjs-aws/pull/992) [`6a96ac8ca144720825e9066b2e2d0ab0532bf0f0`](https://github.com/opennextjs/opennextjs-aws/commit/6a96ac8ca144720825e9066b2e2d0ab0532bf0f0) Thanks [@vicb](https://github.com/vicb)! - perf(OpenNextResponse): do not store the chunks for streamed responses

  There is no need to store the chunks for streamed responses.
  Not storing the chunks allows saving memory.

- [#977](https://github.com/opennextjs/opennextjs-aws/pull/977) [`784fb89d276cf53ebb080874da81f64735795df2`](https://github.com/opennextjs/opennextjs-aws/commit/784fb89d276cf53ebb080874da81f64735795df2) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Avoid merging Location header on response when its an array

- [#991](https://github.com/opennextjs/opennextjs-aws/pull/991) [`c6e0005bf408a43136af30f32d20f9201d54d7e4`](https://github.com/opennextjs/opennextjs-aws/commit/c6e0005bf408a43136af30f32d20f9201d54d7e4) Thanks [@anonrig](https://github.com/anonrig)! - Improves the performance of generating responses

- [#994](https://github.com/opennextjs/opennextjs-aws/pull/994) [`9c9bc1aab393d49f489544e187ca316fd3e02971`](https://github.com/opennextjs/opennextjs-aws/commit/9c9bc1aab393d49f489544e187ca316fd3e02971) Thanks [@vicb](https://github.com/vicb)! - refactor(StreamCreator): allow opting-out of retaining the chunks

## 3.8.0

### Minor Changes

- [#981](https://github.com/opennextjs/opennextjs-aws/pull/981) [`23ed1df6b887526dc8b573c0ea099b4009b410ec`](https://github.com/opennextjs/opennextjs-aws/commit/23ed1df6b887526dc8b573c0ea099b4009b410ec) Thanks [@dirkdev98](https://github.com/dirkdev98)! - feat: Add option to align with Next.js execution order for headers in middleware and next.config.js

### Patch Changes

- [#974](https://github.com/opennextjs/opennextjs-aws/pull/974) [`e8f0f5d578ccacf909cc9f6e66eadeb0da07a6f2`](https://github.com/opennextjs/opennextjs-aws/commit/e8f0f5d578ccacf909cc9f6e66eadeb0da07a6f2) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Ensure middleware rewrite status code is properly propagated to cache interceptor

- [#988](https://github.com/opennextjs/opennextjs-aws/pull/988) [`4a1174744d871d281e452d46b7bfa276bb1343d5`](https://github.com/opennextjs/opennextjs-aws/commit/4a1174744d871d281e452d46b7bfa276bb1343d5) Thanks [@vicb](https://github.com/vicb)! - fix: bypass next tag cache when there are no tags to check

- [#979](https://github.com/opennextjs/opennextjs-aws/pull/979) [`911ecd248ed4c12971d4f686ac3bb224f31b1b29`](https://github.com/opennextjs/opennextjs-aws/commit/911ecd248ed4c12971d4f686ac3bb224f31b1b29) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(build): Improve regex in copy traced files to skip symbolic links

## 3.7.7

### Patch Changes

- [#982](https://github.com/opennextjs/opennextjs-aws/pull/982) [`3e4843680720949f8d372957a130b7bc73736dc4`](https://github.com/opennextjs/opennextjs-aws/commit/3e4843680720949f8d372957a130b7bc73736dc4) Thanks [@vicb](https://github.com/vicb)! - fix: allow bypassing the Tag Cache in the interceptor

- [#975](https://github.com/opennextjs/opennextjs-aws/pull/975) [`fd95b22e60d0b405fda43b7a000f01d063538fdc`](https://github.com/opennextjs/opennextjs-aws/commit/fd95b22e60d0b405fda43b7a000f01d063538fdc) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(build): Refactor fallback values to be dummy overrides in createEdgeBundle

- [#972](https://github.com/opennextjs/opennextjs-aws/pull/972) [`3994aca53bc5e1132c4561de1d191e4288f9b75d`](https://github.com/opennextjs/opennextjs-aws/commit/3994aca53bc5e1132c4561de1d191e4288f9b75d) Thanks [@james-elicx](https://github.com/james-elicx)! - refactor: `compileOpenNextConfig` now takes `openNextConfigPath` only and no more `baseDir`.

  `openNextConfigPath` is now in line with fs APIs: it is either absolute or relative to the working directory (`cwd`).

## 3.7.6

### Patch Changes

- [#964](https://github.com/opennextjs/opennextjs-aws/pull/964) [`05e911fb0638c85ffafa3571560eaeda4f9d5506`](https://github.com/opennextjs/opennextjs-aws/commit/05e911fb0638c85ffafa3571560eaeda4f9d5506) Thanks [@sommeeeer](https://github.com/sommeeeer)! - add(dev-overrides): In memory tagCache with nextMode

- [#959](https://github.com/opennextjs/opennextjs-aws/pull/959) [`31c3740ce7e7058295f2e268b7da251f8afccf5f`](https://github.com/opennextjs/opennextjs-aws/commit/31c3740ce7e7058295f2e268b7da251f8afccf5f) Thanks [@vicb](https://github.com/vicb)! - fix(cacheInterceptor): route cache handling

- [#967](https://github.com/opennextjs/opennextjs-aws/pull/967) [`580fad1588f2d8edb541d19ede0510a9609ef8c3`](https://github.com/opennextjs/opennextjs-aws/commit/580fad1588f2d8edb541d19ede0510a9609ef8c3) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(dev-overrides): Make fs-dev tagCache override work with BUILD_ID

- [#966](https://github.com/opennextjs/opennextjs-aws/pull/966) [`ef4948b0534828a8a2e5b67ae5473c8160b3f18b`](https://github.com/opennextjs/opennextjs-aws/commit/ef4948b0534828a8a2e5b67ae5473c8160b3f18b) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(fs-dev): Make Image optimization work locally

- [#963](https://github.com/opennextjs/opennextjs-aws/pull/963) [`3b28a998f549adb1ec8e76b896d5e5b201df7f8f`](https://github.com/opennextjs/opennextjs-aws/commit/3b28a998f549adb1ec8e76b896d5e5b201df7f8f) Thanks [@grabmateusz](https://github.com/grabmateusz)! - fix: createAssets fails in case of broken JSON in fetch cache

- [#965](https://github.com/opennextjs/opennextjs-aws/pull/965) [`01f8461fb215704a01980073ca9223c40c54de27`](https://github.com/opennextjs/opennextjs-aws/commit/01f8461fb215704a01980073ca9223c40c54de27) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(express-dev): Disable x-powered-by header

## 3.7.5

### Patch Changes

- [#950](https://github.com/opennextjs/opennextjs-aws/pull/950) [`58789c9018a2e2d2404b334b4e21bea8fd3e949f`](https://github.com/opennextjs/opennextjs-aws/commit/58789c9018a2e2d2404b334b4e21bea8fd3e949f) Thanks [@sommeeeer](https://github.com/sommeeeer)! - chore: Exclude more packages

  Will skip these packages now aswell:

  - "typescript"
  - "next/dist/compiled/babel"
  - "next/dist/compiled/babel-packages"
  - "next/dist/compiled/amphtml-validator"

- [#952](https://github.com/opennextjs/opennextjs-aws/pull/952) [`551dc85ec6f6e7ccb209ecc957c2c19b4ce1e6f6`](https://github.com/opennextjs/opennextjs-aws/commit/551dc85ec6f6e7ccb209ecc957c2c19b4ce1e6f6) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Add automatic response cleanup via AbortSignal

  These changes will make `request.signal.onabort` work in route handlers for `node`, `cloudflare-node` and `express-dev` wrappers.

- [#955](https://github.com/opennextjs/opennextjs-aws/pull/955) [`5bf7a7b42f8aad2f7385bd4c2f905abc260db963`](https://github.com/opennextjs/opennextjs-aws/commit/5bf7a7b42f8aad2f7385bd4c2f905abc260db963) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(build): Add 22.18.0 to affected nodeVersion in dereference symlink workaround"

- [#954](https://github.com/opennextjs/opennextjs-aws/pull/954) [`99d89098fb8626357da87886099ff900af5b339e`](https://github.com/opennextjs/opennextjs-aws/commit/99d89098fb8626357da87886099ff900af5b339e) Thanks [@conico974](https://github.com/conico974)! - add support for route type in cache interceptor

- [#953](https://github.com/opennextjs/opennextjs-aws/pull/953) [`0d57c115a9568db9d13e766f184497198d8fc1b1`](https://github.com/opennextjs/opennextjs-aws/commit/0d57c115a9568db9d13e766f184497198d8fc1b1) Thanks [@szcharlesji](https://github.com/szcharlesji)! - Clean output directory before `next build`

- [#948](https://github.com/opennextjs/opennextjs-aws/pull/948) [`042dfd91c5f4e7d1485755402c074abd25acfb8e`](https://github.com/opennextjs/opennextjs-aws/commit/042dfd91c5f4e7d1485755402c074abd25acfb8e) Thanks [@sommeeeer](https://github.com/sommeeeer)! - add(patches): Drop babel from getting pulled in by node-environment

## 3.7.4

### Patch Changes

- [#945](https://github.com/opennextjs/opennextjs-aws/pull/945) [`75a31ddfc203a5e8fb33c7aa9bf87c92de783709`](https://github.com/opennextjs/opennextjs-aws/commit/75a31ddfc203a5e8fb33c7aa9bf87c92de783709) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Validate statusCode is number and not NaN in OpenNextNodeResponse constructor

## 3.7.3

### Patch Changes

- [#887](https://github.com/opennextjs/opennextjs-aws/pull/887) [`352e4b28130f8a349d02904d9754d299a4deedf4`](https://github.com/opennextjs/opennextjs-aws/commit/352e4b28130f8a349d02904d9754d299a4deedf4) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(expres-dev): Ensure x-forwarded-proto and \_\_NEXT_PRIVATE_ORIGIN is set

- [#926](https://github.com/opennextjs/opennextjs-aws/pull/926) [`075cc96512c77b62e5f0087d7b4c5b46fbba00bc`](https://github.com/opennextjs/opennextjs-aws/commit/075cc96512c77b62e5f0087d7b4c5b46fbba00bc) Thanks [@psyrenpark](https://github.com/psyrenpark)! - Fix output for edge-functions

- [#941](https://github.com/opennextjs/opennextjs-aws/pull/941) [`9b0c021cf2c65984945dd965677f233221eae429`](https://github.com/opennextjs/opennextjs-aws/commit/9b0c021cf2c65984945dd965677f233221eae429) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Normalize the Location header in redirects

  Normalizes the Location header to either be a relative path or a full URL.
  If the Location header is relative to the host, it will return a relative path.
  If it is an absolute URL, it will return the full URL.
  We want to match the behavior of `next start`.
  Query parameters in redirects from Next Config are encoded, but from the middleware they are not touched.

- [#942](https://github.com/opennextjs/opennextjs-aws/pull/942) [`70febbc5ae92083b1dd01a2e4aa262e5b716603e`](https://github.com/opennextjs/opennextjs-aws/commit/70febbc5ae92083b1dd01a2e4aa262e5b716603e) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Propagate the status code in middleware rewrites

- [#944](https://github.com/opennextjs/opennextjs-aws/pull/944) [`b9635d09500c6638a1cfaa8b4a0622c1fc957727`](https://github.com/opennextjs/opennextjs-aws/commit/b9635d09500c6638a1cfaa8b4a0622c1fc957727) Thanks [@conico974](https://github.com/conico974)! - Add a new option to bypass checking the tag cache from an incremental cache get

- [#939](https://github.com/opennextjs/opennextjs-aws/pull/939) [`521346b73a36d6109dc56cdbde00feebd3805a1c`](https://github.com/opennextjs/opennextjs-aws/commit/521346b73a36d6109dc56cdbde00feebd3805a1c) Thanks [@conico974](https://github.com/conico974)! - fix locked readable stream in the composable cache

## 3.7.2

### Patch Changes

- [#931](https://github.com/opennextjs/opennextjs-aws/pull/931) [`c48ac9565863706486f796a75aaecdd27aebd551`](https://github.com/opennextjs/opennextjs-aws/commit/c48ac9565863706486f796a75aaecdd27aebd551) Thanks [@vicb](https://github.com/vicb)! - refactor the CodePatcher

- [#934](https://github.com/opennextjs/opennextjs-aws/pull/934) [`bfde44ebbe65677f8e577ed6b798f82979d4778b`](https://github.com/opennextjs/opennextjs-aws/commit/bfde44ebbe65677f8e577ed6b798f82979d4778b) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Workaround for broken symlink dereferencing in Node 22.17.0 and 22.17.1

  The `dereference: true` option in `fs.cpSync()` is broken on version 22.17.0 and 22.17.1. This fix will do it manually for the binaries in `node_modules/.bin`.

  Issue in Node: https://github.com/nodejs/node/issues/59168

- [#935](https://github.com/opennextjs/opennextjs-aws/pull/935) [`3b234952504ab108dd921a899c67e5bd895c38b4`](https://github.com/opennextjs/opennextjs-aws/commit/3b234952504ab108dd921a899c67e5bd895c38b4) Thanks [@conico974](https://github.com/conico974)! - Fix preview mode in cache interceptor

- [#938](https://github.com/opennextjs/opennextjs-aws/pull/938) [`af6e752efacd56dec03640ccab32cee590322f8c`](https://github.com/opennextjs/opennextjs-aws/commit/af6e752efacd56dec03640ccab32cee590322f8c) Thanks [@jonkwheeler](https://github.com/jonkwheeler)! - set the correct 500 status code on internal server error

## 3.7.1

### Patch Changes

- [#922](https://github.com/opennextjs/opennextjs-aws/pull/922) [`d7d3966e13c1c42d03da1eacad91961ebb3f45ac`](https://github.com/opennextjs/opennextjs-aws/commit/d7d3966e13c1c42d03da1eacad91961ebb3f45ac) Thanks [@vicb](https://github.com/vicb)! - fix: middleware configuration type

- [#928](https://github.com/opennextjs/opennextjs-aws/pull/928) [`071d94ee5ad8484b349669d73d09cdc1cc8a3a19`](https://github.com/opennextjs/opennextjs-aws/commit/071d94ee5ad8484b349669d73d09cdc1cc8a3a19) Thanks [@conico974](https://github.com/conico974)! - Fix for Next 15.4+

## 3.7.0

### Minor Changes

- [#917](https://github.com/opennextjs/opennextjs-aws/pull/917) [`60848d97c37b868bd6d8f43f1ccd634d422083b7`](https://github.com/opennextjs/opennextjs-aws/commit/60848d97c37b868bd6d8f43f1ccd634d422083b7) Thanks [@vicb](https://github.com/vicb)! - Add an asset resolver

### Patch Changes

- [#916](https://github.com/opennextjs/opennextjs-aws/pull/916) [`f2c86cabcc16f0503c51b0ffd3063400fa682458`](https://github.com/opennextjs/opennextjs-aws/commit/f2c86cabcc16f0503c51b0ffd3063400fa682458) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: add vary header to cache interceptor

- [#914](https://github.com/opennextjs/opennextjs-aws/pull/914) [`7d60df5cbd5819975dbda69e65146ca73538608a`](https://github.com/opennextjs/opennextjs-aws/commit/7d60df5cbd5819975dbda69e65146ca73538608a) Thanks [@conico974](https://github.com/conico974)! - add the OPEN_NEXT_REQUEST_ID_HEADER env variable that allow to always have the request id header

## 3.6.6

### Patch Changes

- [#896](https://github.com/opennextjs/opennextjs-aws/pull/896) [`7c99feb3141f1286d6d731ce4a1d53032705434c`](https://github.com/opennextjs/opennextjs-aws/commit/7c99feb3141f1286d6d731ce4a1d53032705434c) Thanks [@vicb](https://github.com/vicb)! - Disable background route preloading for Next >= 14

- [#905](https://github.com/opennextjs/opennextjs-aws/pull/905) [`f46bc000387467dff2753eeac4cab1d1c9a1389c`](https://github.com/opennextjs/opennextjs-aws/commit/f46bc000387467dff2753eeac4cab1d1c9a1389c) Thanks [@chiakaiming](https://github.com/chiakaiming)! - fix dataRoutes omitting basePath in page router (#897)

- [#883](https://github.com/opennextjs/opennextjs-aws/pull/883) [`622230101ee8916422ed65d0fb326d816a9ea1bc`](https://github.com/opennextjs/opennextjs-aws/commit/622230101ee8916422ed65d0fb326d816a9ea1bc) Thanks [@makepanic](https://github.com/makepanic)! - fix: move cache assets instead of copying them

- [#906](https://github.com/opennextjs/opennextjs-aws/pull/906) [`c5421facd6246b9a653b3cff3c00629362084555`](https://github.com/opennextjs/opennextjs-aws/commit/c5421facd6246b9a653b3cff3c00629362084555) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(edge-converter): Ensure null body status codes dont return a body

- [#907](https://github.com/opennextjs/opennextjs-aws/pull/907) [`fc14edeb3c38f0307a7d81e8197fd0c9f16be261`](https://github.com/opennextjs/opennextjs-aws/commit/fc14edeb3c38f0307a7d81e8197fd0c9f16be261) Thanks [@conico974](https://github.com/conico974)! - Fix incorrect status code being sent from interceptor

- [#904](https://github.com/opennextjs/opennextjs-aws/pull/904) [`075be1e53dcbd4253e5700ddec872e3354ea6d06`](https://github.com/opennextjs/opennextjs-aws/commit/075be1e53dcbd4253e5700ddec872e3354ea6d06) Thanks [@artabr](https://github.com/artabr)! - - add css files to server bundle for optimizeCss feature to work

  - load all manifests and configs in copyTracedFiles in one place once

## 3.6.5

### Patch Changes

- [#889](https://github.com/opennextjs/opennextjs-aws/pull/889) [`caa57b3ef11f5d2409bf7d64665f8a917bb15486`](https://github.com/opennextjs/opennextjs-aws/commit/caa57b3ef11f5d2409bf7d64665f8a917bb15486) Thanks [@vicb](https://github.com/vicb)! - fix cookie decoding for Node and Cloudflare

- [#891](https://github.com/opennextjs/opennextjs-aws/pull/891) [`de687b29fe9205245dcf23585813cf8faafce5c2`](https://github.com/opennextjs/opennextjs-aws/commit/de687b29fe9205245dcf23585813cf8faafce5c2) Thanks [@vicb](https://github.com/vicb)! - perf: drop `babel` to reduce the server bundle size

## 3.6.4

### Patch Changes

- [#881](https://github.com/opennextjs/opennextjs-aws/pull/881) [`4f146cc049dffe2ee847de78ebe3d2d910fa8ec9`](https://github.com/opennextjs/opennextjs-aws/commit/4f146cc049dffe2ee847de78ebe3d2d910fa8ec9) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(edge): inline PagesManifest in edge bundle

## 3.6.3

### Patch Changes

- [#875](https://github.com/opennextjs/opennextjs-aws/pull/875) [`3ec12c9da38bbfd8598465fdf38ac44c9b8e9c29`](https://github.com/opennextjs/opennextjs-aws/commit/3ec12c9da38bbfd8598465fdf38ac44c9b8e9c29) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: populate static API routes for our staticRouteMatcher

- [#871](https://github.com/opennextjs/opennextjs-aws/pull/871) [`1c2395492036ef1b909f2c22aac3fbb29cbc4c92`](https://github.com/opennextjs/opennextjs-aws/commit/1c2395492036ef1b909f2c22aac3fbb29cbc4c92) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Ensure Location header is properly encoded in redirects happening from next config

- [#876](https://github.com/opennextjs/opennextjs-aws/pull/876) [`4daa8595021edd114bb22d1f22f86b8815e92ec5`](https://github.com/opennextjs/opennextjs-aws/commit/4daa8595021edd114bb22d1f22f86b8815e92ec5) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix(dev-overrides): make assets and imageLoader work with basePath

## 3.6.2

### Patch Changes

- [#864](https://github.com/opennextjs/opennextjs-aws/pull/864) [`daaf38f45e6aa5596fb4dfdb912aee254fcb94e3`](https://github.com/opennextjs/opennextjs-aws/commit/daaf38f45e6aa5596fb4dfdb912aee254fcb94e3) Thanks [@conico974](https://github.com/conico974)! - set process.env.NODE_ENV to production during edge config compilation

- [#863](https://github.com/opennextjs/opennextjs-aws/pull/863) [`d434708d07ac297b5317f4ace990836195bd8b3f`](https://github.com/opennextjs/opennextjs-aws/commit/d434708d07ac297b5317f4ace990836195bd8b3f) Thanks [@dnewbound0](https://github.com/dnewbound0)! - feat: redirect requests with repeated slashes

- [#868](https://github.com/opennextjs/opennextjs-aws/pull/868) [`1bebc1ada498a8466fb1293ba3d57a2147929be4`](https://github.com/opennextjs/opennextjs-aws/commit/1bebc1ada498a8466fb1293ba3d57a2147929be4) Thanks [@conico974](https://github.com/conico974)! - decode path params in cache interceptor

- [#869](https://github.com/opennextjs/opennextjs-aws/pull/869) [`1664d836a64752bd5bdbf9d9a62fde535891a88e`](https://github.com/opennextjs/opennextjs-aws/commit/1664d836a64752bd5bdbf9d9a62fde535891a88e) Thanks [@sommeeeer](https://github.com/sommeeeer)! - chore: bump esbuild to latest version (0.25.4)

- [#862](https://github.com/opennextjs/opennextjs-aws/pull/862) [`d6889d89c894b35e4bd042404a466fd709f528c1`](https://github.com/opennextjs/opennextjs-aws/commit/d6889d89c894b35e4bd042404a466fd709f528c1) Thanks [@naikaayush](https://github.com/naikaayush)! - fix(middleware): copy wasm files for the external middleware

- [#867](https://github.com/opennextjs/opennextjs-aws/pull/867) [`69a26e76e2354c28c73d9a89bd3c429fe30c3510`](https://github.com/opennextjs/opennextjs-aws/commit/69a26e76e2354c28c73d9a89bd3c429fe30c3510) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: remove leading forward slashes from url in node converter

## 3.6.1

### Patch Changes

- [#851](https://github.com/opennextjs/opennextjs-aws/pull/851) [`68a13a4d56e198629fe1d3ae6e6d4034f3a01c0c`](https://github.com/opennextjs/opennextjs-aws/commit/68a13a4d56e198629fe1d3ae6e6d4034f3a01c0c) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: Ensure cookies set in middleware are available on initial render when using `cookies().get()` from Next.js

- [#860](https://github.com/opennextjs/opennextjs-aws/pull/860) [`2447024cb8f003164fe2ce856a89019e6d048d89`](https://github.com/opennextjs/opennextjs-aws/commit/2447024cb8f003164fe2ce856a89019e6d048d89) Thanks [@conico974](https://github.com/conico974)! - fix cache interceptor for index page

- [#861](https://github.com/opennextjs/opennextjs-aws/pull/861) [`1b7889000ab8c740d42b54dae56f431b8eb86647`](https://github.com/opennextjs/opennextjs-aws/commit/1b7889000ab8c740d42b54dae56f431b8eb86647) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: make fs-dev imageLoader work in monorepo

- [#858](https://github.com/opennextjs/opennextjs-aws/pull/858) [`f25c249407af542bd5ccc6078aecf5d7811c247b`](https://github.com/opennextjs/opennextjs-aws/commit/f25c249407af542bd5ccc6078aecf5d7811c247b) Thanks [@conico974](https://github.com/conico974)! - fix 404 with fallback false on dynamic route

- [#859](https://github.com/opennextjs/opennextjs-aws/pull/859) [`d5d137f7595e6e5e1aa47fbe8dee371968e59402`](https://github.com/opennextjs/opennextjs-aws/commit/d5d137f7595e6e5e1aa47fbe8dee371968e59402) Thanks [@conico974](https://github.com/conico974)! - fix cookies for edge converters

- [#857](https://github.com/opennextjs/opennextjs-aws/pull/857) [`c2da3a8df638b8facdb896e22538a143b3425006`](https://github.com/opennextjs/opennextjs-aws/commit/c2da3a8df638b8facdb896e22538a143b3425006) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: make dev overrides work in monorepo

## 3.6.0

### Minor Changes

- [#843](https://github.com/opennextjs/opennextjs-aws/pull/843) [`64ee6845dd38d8b543ecbe1cda807ae1f9a37a16`](https://github.com/opennextjs/opennextjs-aws/commit/64ee6845dd38d8b543ecbe1cda807ae1f9a37a16) Thanks [@conico974](https://github.com/conico974)! - Introduce support for the composable cache

  BREAKING CHANGE: The interface for the Incremental cache has changed. The new interface use a Cache type instead of a boolean to distinguish between the different types of caches. It also includes a new Cache type for the composable cache. The new interface is as follows:

  ```ts
  export type CacheEntryType = "cache" | "fetch" | "composable";

  export type IncrementalCache = {
    get<CacheType extends CacheEntryType = "cache">(
      key: string,
      cacheType?: CacheType
    ): Promise<WithLastModified<CacheValue<CacheType>> | null>;
    set<CacheType extends CacheEntryType = "cache">(
      key: string,
      value: CacheValue<CacheType>,
      isFetch?: CacheType
    ): Promise<void>;
    delete(key: string): Promise<void>;
    name: string;
  };
  ```

  NextModeTagCache also get a new function `getLastRevalidated` used for the composable cache:

  ```ts
    getLastRevalidated(tags: string[]): Promise<number>;
  ```

### Patch Changes

- [#844](https://github.com/opennextjs/opennextjs-aws/pull/844) [`1ed738fed4184fe1f509c17d87239a6ec89cd014`](https://github.com/opennextjs/opennextjs-aws/commit/1ed738fed4184fe1f509c17d87239a6ec89cd014) Thanks [@conico974](https://github.com/conico974)! - Fix middleware search params with multiple values

- [#833](https://github.com/opennextjs/opennextjs-aws/pull/833) [`3b979a2c18f2cf3f930f89587158fda29645fbbc`](https://github.com/opennextjs/opennextjs-aws/commit/3b979a2c18f2cf3f930f89587158fda29645fbbc) Thanks [@conico974](https://github.com/conico974)! - pass revalidate for ISR/SSG cache

- [#839](https://github.com/opennextjs/opennextjs-aws/pull/839) [`de53c4d2458f22d056320b71bd28567b8ac6ec04`](https://github.com/opennextjs/opennextjs-aws/commit/de53c4d2458f22d056320b71bd28567b8ac6ec04) Thanks [@james-elicx](https://github.com/james-elicx)! - fix edge middleware path on windows

## 3.5.8

### Patch Changes

- [#828](https://github.com/opennextjs/opennextjs-aws/pull/828) [`195b67dfeb2ea0b7402ebb17bcfbdd0c28af01a5`](https://github.com/opennextjs/opennextjs-aws/commit/195b67dfeb2ea0b7402ebb17bcfbdd0c28af01a5) Thanks [@vicb](https://github.com/vicb)! - fix(tagCache): do not call writeTags with an empty list

- [#831](https://github.com/opennextjs/opennextjs-aws/pull/831) [`741b53916af59fd0ef2b41dc7068f3f430f06946`](https://github.com/opennextjs/opennextjs-aws/commit/741b53916af59fd0ef2b41dc7068f3f430f06946) Thanks [@vicb](https://github.com/vicb)! - fix: only report actually copied traced files

- [#835](https://github.com/opennextjs/opennextjs-aws/pull/835) [`4761bf561d7f6b1f99cd0c1e7c28276fb2591344`](https://github.com/opennextjs/opennextjs-aws/commit/4761bf561d7f6b1f99cd0c1e7c28276fb2591344) Thanks [@vicb](https://github.com/vicb)! - trace node packages

- [#830](https://github.com/opennextjs/opennextjs-aws/pull/830) [`af2fd9dbeb524381b5d8135264768356d9292605`](https://github.com/opennextjs/opennextjs-aws/commit/af2fd9dbeb524381b5d8135264768356d9292605) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: return 400 when validateImageParams from Next passes an errorMessage

## 3.5.7

### Patch Changes

- [#825](https://github.com/opennextjs/opennextjs-aws/pull/825) [`5f5d8a69550165b2f19748b09382ed71a7526258`](https://github.com/opennextjs/opennextjs-aws/commit/5f5d8a69550165b2f19748b09382ed71a7526258) Thanks [@conico974](https://github.com/conico974)! - remove prefetch header for next 14.1+

- [#823](https://github.com/opennextjs/opennextjs-aws/pull/823) [`910b57f352c543287c78f3661d0fe8ef7da8b57d`](https://github.com/opennextjs/opennextjs-aws/commit/910b57f352c543287c78f3661d0fe8ef7da8b57d) Thanks [@conico974](https://github.com/conico974)! - fix issue when returning fetch from the middleware
  Also fix an issue that prevented retunning response with an empty body in the middleware

## 3.5.6

### Patch Changes

- [#819](https://github.com/opennextjs/opennextjs-aws/pull/819) [`997b3921f508270da412ce780a6d55b26aa15e9f`](https://github.com/opennextjs/opennextjs-aws/commit/997b3921f508270da412ce780a6d55b26aa15e9f) Thanks [@sommeeeer](https://github.com/sommeeeer)! - Add aws-lambda-compressed wrapper

  New wrapper called `aws-lambda-compressed`. The compression quality for brotli can be configured using the `BROTLI_QUALITY` environment variable. If not set, it defaults to 6.

- [#817](https://github.com/opennextjs/opennextjs-aws/pull/817) [`be3653ae741048cbb61802617032b7f249110d83`](https://github.com/opennextjs/opennextjs-aws/commit/be3653ae741048cbb61802617032b7f249110d83) Thanks [@conico974](https://github.com/conico974)! - fix to not decode searchParams
  fix multivalue query in searchParams for Node

- [#800](https://github.com/opennextjs/opennextjs-aws/pull/800) [`e9b37fd44eb856eb8ae73168bf455ff85dd8b285`](https://github.com/opennextjs/opennextjs-aws/commit/e9b37fd44eb856eb8ae73168bf455ff85dd8b285) Thanks [@conico974](https://github.com/conico974)! - Some perf improvements :
  - Eliminate unnecessary runtime imports (i.e. dev react dependencies and next precompiled dev or turbopack dependencies)
  - Refactor route preloading to be either on-demand or using waitUntil or at the start or during warmerEvent.
  - Add a global function to preload routes when needed.

## 3.5.5

### Patch Changes

- [#814](https://github.com/opennextjs/opennextjs-aws/pull/814) [`c1be82506924887aa560348d1e908d7ca283f3fa`](https://github.com/opennextjs/opennextjs-aws/commit/c1be82506924887aa560348d1e908d7ca283f3fa) Thanks [@conico974](https://github.com/conico974)! - fix cache-control header for fully static page router route

- [#816](https://github.com/opennextjs/opennextjs-aws/pull/816) [`38bda6d4e35e30eba0d80078b89eba0b4eb40fbd`](https://github.com/opennextjs/opennextjs-aws/commit/38bda6d4e35e30eba0d80078b89eba0b4eb40fbd) Thanks [@conico974](https://github.com/conico974)! - return the user 500 in case of middleware error

## 3.5.4

### Patch Changes

- [#810](https://github.com/opennextjs/opennextjs-aws/pull/810) [`bcadd23de8aa5fa2c01c6c22cebea4c4a4019a10`](https://github.com/opennextjs/opennextjs-aws/commit/bcadd23de8aa5fa2c01c6c22cebea4c4a4019a10) Thanks [@conico974](https://github.com/conico974)! - Fix a security vulnerability similar to the recent CVE-2025-29927

- [#805](https://github.com/opennextjs/opennextjs-aws/pull/805) [`1471a52530a25785a44ebc0b4029608c461e636b`](https://github.com/opennextjs/opennextjs-aws/commit/1471a52530a25785a44ebc0b4029608c461e636b) Thanks [@conico974](https://github.com/conico974)! - fix stream not returning in node 21+

- [#796](https://github.com/opennextjs/opennextjs-aws/pull/796) [`c97ced159f4758991e0b9614abfda431fe50bbe6`](https://github.com/opennextjs/opennextjs-aws/commit/c97ced159f4758991e0b9614abfda431fe50bbe6) Thanks [@vicb](https://github.com/vicb)! - Add a `compileEdge` parameter to `compileOpenNextConfig`

- [#802](https://github.com/opennextjs/opennextjs-aws/pull/802) [`8392e22a43430b10338d8e8f73cbbc14148aabbb`](https://github.com/opennextjs/opennextjs-aws/commit/8392e22a43430b10338d8e8f73cbbc14148aabbb) Thanks [@vicb](https://github.com/vicb)! - fix(middleware): copy wasm files for bundled middleware

## 3.5.3

### Patch Changes

- [#782](https://github.com/opennextjs/opennextjs-aws/pull/782) [`a6da6aca4bb066c857aaa77d33b634c7a783abde`](https://github.com/opennextjs/opennextjs-aws/commit/a6da6aca4bb066c857aaa77d33b634c7a783abde) Thanks [@conico974](https://github.com/conico974)! - fix dangling promise on set for the fetch cache

- [#787](https://github.com/opennextjs/opennextjs-aws/pull/787) [`73bffc0470329218f1072caf6185b2b79c4fce8e`](https://github.com/opennextjs/opennextjs-aws/commit/73bffc0470329218f1072caf6185b2b79c4fce8e) Thanks [@vicb](https://github.com/vicb)! - refactor `compareSemver`.

  It now takes a comparison operator and return a boolean, i.e. `compareSemver("1.0", "<=", "1.2.3")`

- [#791](https://github.com/opennextjs/opennextjs-aws/pull/791) [`a01164eb75bb2512ca5762be3dbbd14ea36f3194`](https://github.com/opennextjs/opennextjs-aws/commit/a01164eb75bb2512ca5762be3dbbd14ea36f3194) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix external rewrite for streaming

- [#783](https://github.com/opennextjs/opennextjs-aws/pull/783) [`652550fef4a87de569dc85cb9f98fe4a689fea6f`](https://github.com/opennextjs/opennextjs-aws/commit/652550fef4a87de569dc85cb9f98fe4a689fea6f) Thanks [@conico974](https://github.com/conico974)! - fix fetch and unstable_cache not working for ISR requests

- [#777](https://github.com/opennextjs/opennextjs-aws/pull/777) [`4dc08a9f8d1e81bb1c1a2e6cb78d8451f7c73a44`](https://github.com/opennextjs/opennextjs-aws/commit/4dc08a9f8d1e81bb1c1a2e6cb78d8451f7c73a44) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: remove internal next headers in middleware response

- [#790](https://github.com/opennextjs/opennextjs-aws/pull/790) [`b3d0c5651370b27686eaf35dd4295a0a6c9c9f37`](https://github.com/opennextjs/opennextjs-aws/commit/b3d0c5651370b27686eaf35dd4295a0a6c9c9f37) Thanks [@vicb](https://github.com/vicb)! - fix `extractVersionedField` to always extract when no version is specified

- [#776](https://github.com/opennextjs/opennextjs-aws/pull/776) [`972078366953dcb59069508c6b2a46b22c78f22b`](https://github.com/opennextjs/opennextjs-aws/commit/972078366953dcb59069508c6b2a46b22c78f22b) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: add cookies in express-dev wrapper

- [#773](https://github.com/opennextjs/opennextjs-aws/pull/773) [`daa330b22e8b69b1a515e5a5cacfe8a9da418ba7`](https://github.com/opennextjs/opennextjs-aws/commit/daa330b22e8b69b1a515e5a5cacfe8a9da418ba7) Thanks [@conico974](https://github.com/conico974)! - Add additional params to the queue override

- [#784](https://github.com/opennextjs/opennextjs-aws/pull/784) [`4428f8a86edf6219c509a5f5c0c90213fdccc309`](https://github.com/opennextjs/opennextjs-aws/commit/4428f8a86edf6219c509a5f5c0c90213fdccc309) Thanks [@conico974](https://github.com/conico974)! - Fix instrumentation dependency not properly copied

## 3.5.2

### Patch Changes

- [#767](https://github.com/opennextjs/opennextjs-aws/pull/767) [`068ce66f31964543c88c7bdd1fa53f7adb76ab3d`](https://github.com/opennextjs/opennextjs-aws/commit/068ce66f31964543c88c7bdd1fa53f7adb76ab3d) Thanks [@conico974](https://github.com/conico974)! - Fix api rewrite destination with i18n and query not forwarded on rewrite

- [#769](https://github.com/opennextjs/opennextjs-aws/pull/769) [`45e9e67892075e088774760cf3d8e027b2a539b4`](https://github.com/opennextjs/opennextjs-aws/commit/45e9e67892075e088774760cf3d8e027b2a539b4) Thanks [@sommeeeer](https://github.com/sommeeeer)! - Fix: Ignore packages under the @img/\* scope to exclude sharp from the server bundle.

## 3.5.1

### Patch Changes

- [#759](https://github.com/opennextjs/opennextjs-aws/pull/759) [`34511ffffc8678edf1b13256cc326caefa0b4709`](https://github.com/opennextjs/opennextjs-aws/commit/34511ffffc8678edf1b13256cc326caefa0b4709) Thanks [@conico974](https://github.com/conico974)! - Fix locale not properly defined when used in middleware with domains
  Handle locale redirect directly in the routing layer

- [#761](https://github.com/opennextjs/opennextjs-aws/pull/761) [`7b4ea5cffa21b89cb200809727b66ba033024915`](https://github.com/opennextjs/opennextjs-aws/commit/7b4ea5cffa21b89cb200809727b66ba033024915) Thanks [@conico974](https://github.com/conico974)! - Fix path localization for the middleware when using both `localeDetection:false` and domains

## 3.5.0

### Minor Changes

- [#740](https://github.com/opennextjs/opennextjs-aws/pull/740) [`6ff03ec8d50ada5eb04de11b14ae670382707f30`](https://github.com/opennextjs/opennextjs-aws/commit/6ff03ec8d50ada5eb04de11b14ae670382707f30) Thanks [@vicb](https://github.com/vicb)! - refactor: lastModified moved to ALS

  BREAKING CHANGE: `lastModified` is moved to ALS as a number from a global map indexed by `requestId`

- [#756](https://github.com/opennextjs/opennextjs-aws/pull/756) [`bfef3635a9a375fba43547007d2e27e7406c5910`](https://github.com/opennextjs/opennextjs-aws/commit/bfef3635a9a375fba43547007d2e27e7406c5910) Thanks [@conico974](https://github.com/conico974)! - fix page router json data for next 15.2

  This PR also use `getRequestHandlerWithMetadata` instead of `getRequestHandler` to allow assign metadata to the request.

  BREAKING CHANGE: `MiddlewareResult` now contains `initialURL` instead of `initialPath`

- [#725](https://github.com/opennextjs/opennextjs-aws/pull/725) [`096c2732cbb8a9e77a9f152d8aac87321fa335ae`](https://github.com/opennextjs/opennextjs-aws/commit/096c2732cbb8a9e77a9f152d8aac87321fa335ae) Thanks [@conico974](https://github.com/conico974)! - Add support for the node middleware

- [#733](https://github.com/opennextjs/opennextjs-aws/pull/733) [`b59027a5899d25dd5263d1a272b33ec23fb683d3`](https://github.com/opennextjs/opennextjs-aws/commit/b59027a5899d25dd5263d1a272b33ec23fb683d3) Thanks [@vicb](https://github.com/vicb)! - refactor: `waitUntil` passed around via ALS and `OpenNextHandler` signature has changed

  BREAKING CHANGE: `waitUntil` is passed around via ALS to fix #713.

  `globalThis.openNextWaitUntil` is no more available, you can access `waitUntil`
  on the ALS context: `globalThis.__openNextAls.getStore()`

  The `OpenNextHandler` signature has changed: the second parameter was a `StreamCreator`.
  It was changed to be of type `OpenNextHandlerOptions` which has both a `streamCreator` key
  and a `waitUntil` key.

  If you use a custom wrapper, you need to update the call to the handler as follow:

  ```ts
  // before
  globalThis.openNextWaitUntil = myWaitUntil;
  handler(internalEvent, myStreamCreator);

  // after
  handler(internalEvent, {
    streamCreator: myStreamCreator,
    waitUntil: myWaitUntil,
  });
  ```

- [#717](https://github.com/opennextjs/opennextjs-aws/pull/717) [`b0b1f7776b41612d2638a33e3c9ced8c42afab0a`](https://github.com/opennextjs/opennextjs-aws/commit/b0b1f7776b41612d2638a33e3c9ced8c42afab0a) Thanks [@conico974](https://github.com/conico974)! - introduce a new optional mode for the tag cache

### Patch Changes

- [#750](https://github.com/opennextjs/opennextjs-aws/pull/750) [`c4b0a78eedf6d0e8011bdaade9603a64e5f29338`](https://github.com/opennextjs/opennextjs-aws/commit/c4b0a78eedf6d0e8011bdaade9603a64e5f29338) Thanks [@sommeeeer](https://github.com/sommeeeer)! - add: s3 lite override for loading images in the image optimization server

  `s3-lite` override for image loading. Uses `aws4fetch` to get the objects from your s3 bucket. This will make the image optimization server work without the aws s3 sdk. This override introduces a new environment variable called `BUCKET_REGION`. It will fallback to `AWS_REGION` ?? `AWS_DEFAULT_REGION` if undefined. This will require no additional change in IAC for most users.

  ```ts
  import type { OpenNextConfig } from "@opennextjs/aws/types/open-next";
  const config = {
    default: {},
    imageOptimization: {
      loader: "s3-lite",
    },
  } satisfies OpenNextConfig;

  export default config;
  ```

- [#727](https://github.com/opennextjs/opennextjs-aws/pull/727) [`867defe3ceacdd1079594202eae1f82391bdcd89`](https://github.com/opennextjs/opennextjs-aws/commit/867defe3ceacdd1079594202eae1f82391bdcd89) Thanks [@dario-piotrowicz](https://github.com/dario-piotrowicz)! - add and expose new `CachedFetchValue` type

- [#752](https://github.com/opennextjs/opennextjs-aws/pull/752) [`e48951fcb5882b536e67581feac489cd1689ffe9`](https://github.com/opennextjs/opennextjs-aws/commit/e48951fcb5882b536e67581feac489cd1689ffe9) Thanks [@vicb](https://github.com/vicb)! - `InternalEvent#url` is now a full URL

  BREAKING CHANGE: `InternalEvent#url` was only composed of the path and search query before.

  Custom converters should be updated to populate the full URL instead.

- [#745](https://github.com/opennextjs/opennextjs-aws/pull/745) [`ab7466f443178f3e6e0df512fd990e526ea516e7`](https://github.com/opennextjs/opennextjs-aws/commit/ab7466f443178f3e6e0df512fd990e526ea516e7) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: tagCache in initializationFunction

  Add correct typing to tagCache in initializationFunction and also adds it to the `overrides` in `compileTagCacheProvider` function.

## 3.4.2

### Patch Changes

- [#722](https://github.com/opennextjs/opennextjs-aws/pull/722) [`dd9face0d31d994890b5668b1f117775adccf274`](https://github.com/opennextjs/opennextjs-aws/commit/dd9face0d31d994890b5668b1f117775adccf274) Thanks [@vicb](https://github.com/vicb)! - fix(cloudflare): enable trailiing slash redirect

- [#718](https://github.com/opennextjs/opennextjs-aws/pull/718) [`14b81827f9078b98e32115fb5cfe706d03d64537`](https://github.com/opennextjs/opennextjs-aws/commit/14b81827f9078b98e32115fb5cfe706d03d64537) Thanks [@vicb](https://github.com/vicb)! - fix(cloudflare): PPR in wrangler dev

  PPR works fine when deployed but not in dev because of bug in miniflare.
  Adding a workaround until the bug is fixed upstream.

- [#724](https://github.com/opennextjs/opennextjs-aws/pull/724) [`94d6eca5e8baa6f93734a2ba1dbfbf0083252c75`](https://github.com/opennextjs/opennextjs-aws/commit/94d6eca5e8baa6f93734a2ba1dbfbf0083252c75) Thanks [@dario-piotrowicz](https://github.com/dario-piotrowicz)! - fix: remove `cf-connecting-ip` headers from external override requests

  this change removes `cf-connecting-ip` headers from requests being sent to
  external urls during rewrites, this allows such overrides, when run inside a
  Cloudflare worker to rewrite to urls also hosted on Cloudflare

- [#715](https://github.com/opennextjs/opennextjs-aws/pull/715) [`843497bac327206aeac4db585ac1663fc6c14ced`](https://github.com/opennextjs/opennextjs-aws/commit/843497bac327206aeac4db585ac1663fc6c14ced) Thanks [@vicb](https://github.com/vicb)! - Dump ESBuild build metadata to `<bundle>.meta.json` in debug mode

## 3.4.1

### Patch Changes

- [#708](https://github.com/opennextjs/opennextjs-aws/pull/708) [`7eda030388880d8ad25d3f4692e24bac31b7ec4f`](https://github.com/opennextjs/opennextjs-aws/commit/7eda030388880d8ad25d3f4692e24bac31b7ec4f) Thanks [@sommeeeer](https://github.com/sommeeeer)! - fix: add early return for downplayed aws-sdk errors

  In the logger adapter:

  An issue was identified where downplayed errors from the aws-sdk client (f.ex NoSuchKey from S3) would not return from the function early. This caused unnecessary invocation of `console.error` outside the conditional.

- [#704](https://github.com/opennextjs/opennextjs-aws/pull/704) [`e5678b39e0f3c21d3e30d08a89f5cb0acdd3d050`](https://github.com/opennextjs/opennextjs-aws/commit/e5678b39e0f3c21d3e30d08a89f5cb0acdd3d050) Thanks [@dario-piotrowicz](https://github.com/dario-piotrowicz)! - fix: make sure edge function entries are properly awaited

- [#702](https://github.com/opennextjs/opennextjs-aws/pull/702) [`1981a47dd3dbc77066d2bf5cad5d5d406fecb010`](https://github.com/opennextjs/opennextjs-aws/commit/1981a47dd3dbc77066d2bf5cad5d5d406fecb010) Thanks [@vicb](https://github.com/vicb)! - refactor(cache): deprecate global disableDynamoDBCache and disableIncrementalCache

  In the cache adapter:

  - `globalThis.disableDynamoDBCache` is deprecated and will be removed.
    use `globalThis.openNextConfig.dangerous?.disableTagCache` instead.
  - `globalThis.disableIncrementalCache` is deprecated and will be removed.
    use `globalThis.openNextConfig.dangerous?.disableIncrementalCache` instead.

- [#709](https://github.com/opennextjs/opennextjs-aws/pull/709) [`b4ad0f0e0f6069ca87f3b72c23d655cedebc86e5`](https://github.com/opennextjs/opennextjs-aws/commit/b4ad0f0e0f6069ca87f3b72c23d655cedebc86e5) Thanks [@conico974](https://github.com/conico974)! - fix: stableIncrementalCache is only used for Next.js >= 14.1

## 3.4.0

### Minor Changes

- [#689](https://github.com/opennextjs/opennextjs-aws/pull/689) [`e8f6dc8c7a421e316f5fbed03dcb82bb860c5249`](https://github.com/opennextjs/opennextjs-aws/commit/e8f6dc8c7a421e316f5fbed03dcb82bb860c5249) Thanks [@conico974](https://github.com/conico974)! - Added some override for debugging OpenNext locally

- [#699](https://github.com/opennextjs/opennextjs-aws/pull/699) [`eaa9ef8daf2fc454139c77ce0e100cb48da15561`](https://github.com/opennextjs/opennextjs-aws/commit/eaa9ef8daf2fc454139c77ce0e100cb48da15561) Thanks [@conico974](https://github.com/conico974)! - Add a new multi-tiered incremental cache

- [#665](https://github.com/opennextjs/opennextjs-aws/pull/665) [`ae7fb9c5d24ecf3eeb99682aa34bcbe0adb45675`](https://github.com/opennextjs/opennextjs-aws/commit/ae7fb9c5d24ecf3eeb99682aa34bcbe0adb45675) Thanks [@conico974](https://github.com/conico974)! - Add an override to automatically invalidate the CDN (not enabled by default)

### Patch Changes

- [#701](https://github.com/opennextjs/opennextjs-aws/pull/701) [`00ce837cb98e5902316f26163c9fb927058f956c`](https://github.com/opennextjs/opennextjs-aws/commit/00ce837cb98e5902316f26163c9fb927058f956c) Thanks [@james-elicx](https://github.com/james-elicx)! - refactor: use utility for cross-platform path regex construction

- [#698](https://github.com/opennextjs/opennextjs-aws/pull/698) [`d1cea5601943afaa197d56f931593234f351c441`](https://github.com/opennextjs/opennextjs-aws/commit/d1cea5601943afaa197d56f931593234f351c441) Thanks [@conico974](https://github.com/conico974)! - Fix external rewrites for binary data

- [#694](https://github.com/opennextjs/opennextjs-aws/pull/694) [`6884444cb929ab60c074c918954d24100f4e9668`](https://github.com/opennextjs/opennextjs-aws/commit/6884444cb929ab60c074c918954d24100f4e9668) Thanks [@james-elicx](https://github.com/james-elicx)! - Mark the host header as trusted when the OpenNext project has external middleware to align with normal behavior for the Next.js server.

- [#688](https://github.com/opennextjs/opennextjs-aws/pull/688) [`86916bfd9246a63f321352bb11346eeb0ca3f6da`](https://github.com/opennextjs/opennextjs-aws/commit/86916bfd9246a63f321352bb11346eeb0ca3f6da) Thanks [@vicb](https://github.com/vicb)! - fix city name header encoding

  - encode the header in cloudflare wrapper
  - decode the header in the routing layer

- [#695](https://github.com/opennextjs/opennextjs-aws/pull/695) [`e708ec4d9f4c87d3249a01382482347d295ed28a`](https://github.com/opennextjs/opennextjs-aws/commit/e708ec4d9f4c87d3249a01382482347d295ed28a) Thanks [@james-elicx](https://github.com/james-elicx)! - Fix esbuild edge plugins not matching Windows paths.

## 3.3.1

### Patch Changes

- [#684](https://github.com/opennextjs/opennextjs-aws/pull/684) [`9595714ac23e5f131b879d04d5cfb2a5d11bdbdd`](https://github.com/opennextjs/opennextjs-aws/commit/9595714ac23e5f131b879d04d5cfb2a5d11bdbdd) Thanks [@vicb](https://github.com/vicb)! - fix: fetch cache does not depend on tag cache being enabled

- [#685](https://github.com/opennextjs/opennextjs-aws/pull/685) [`4e88b47935523de1d15da067b56105bd6be91e47`](https://github.com/opennextjs/opennextjs-aws/commit/4e88b47935523de1d15da067b56105bd6be91e47) Thanks [@conico974](https://github.com/conico974)! - fix html cache headers with i18n

- [#673](https://github.com/opennextjs/opennextjs-aws/pull/673) [`7140ca56e1e88d7a7cae327eceb3ef8c2fde2a1e`](https://github.com/opennextjs/opennextjs-aws/commit/7140ca56e1e88d7a7cae327eceb3ef8c2fde2a1e) Thanks [@conico974](https://github.com/conico974)! - Add additional metadata to RoutingResult

  For some future features [#658](https://github.com/opennextjs/opennextjs-aws/issues/658) (and bug fix [#677](https://github.com/opennextjs/opennextjs-aws/issues/677)) we need to add some additional metadata to the RoutingResult.
  This PR adds 2 new fields to the RoutingResult: `initialPath` and `resolvedRoutes`

## 3.3.0

### Minor Changes

- [#663](https://github.com/opennextjs/opennextjs-aws/pull/663) [`4d328e3fc306b878e9497986baa65bfd1d4de66a`](https://github.com/opennextjs/opennextjs-aws/commit/4d328e3fc306b878e9497986baa65bfd1d4de66a) Thanks [@vicb](https://github.com/vicb)! - refactor: move StreamCreator to types/open-next

- [#649](https://github.com/opennextjs/opennextjs-aws/pull/649) [`2b2a48b70ae95b5e600ac2e4b7f2df8702c5c26e`](https://github.com/opennextjs/opennextjs-aws/commit/2b2a48b70ae95b5e600ac2e4b7f2df8702c5c26e) Thanks [@vicb](https://github.com/vicb)! - feat: Add support for OPEN_NEXT_ERROR_LOG_LEVEL

  OPEN_NEXT_ERROR_LOG_LEVEL is the minimal error level from which internal errors are logged.
  It can be set to:

  - "0" / "debug"
  - "1" / "warn" (default)
  - "2" / "error"

- [#642](https://github.com/opennextjs/opennextjs-aws/pull/642) [`0ac604e5867497cc93fb677b5ebc28ef87e057f8`](https://github.com/opennextjs/opennextjs-aws/commit/0ac604e5867497cc93fb677b5ebc28ef87e057f8) Thanks [@vicb](https://github.com/vicb)! - feat: add a cloudflare-streaming wrapper

### Patch Changes

- [#644](https://github.com/opennextjs/opennextjs-aws/pull/644) [`f685ddea8f8a5c82591dc02713aff7138f2d9896`](https://github.com/opennextjs/opennextjs-aws/commit/f685ddea8f8a5c82591dc02713aff7138f2d9896) Thanks [@vicb](https://github.com/vicb)! - fix(cloudflare): cloudflare-streaming do not use the edge runtime

- [#650](https://github.com/opennextjs/opennextjs-aws/pull/650) [`ef1fe48d570863266c271e5dedaf02b943849ded`](https://github.com/opennextjs/opennextjs-aws/commit/ef1fe48d570863266c271e5dedaf02b943849ded) Thanks [@vicb](https://github.com/vicb)! - fix: dummy override errors

- [#664](https://github.com/opennextjs/opennextjs-aws/pull/664) [`8ab921f8b5bd40c7ba109ccef3e59a6c24283fb2`](https://github.com/opennextjs/opennextjs-aws/commit/8ab921f8b5bd40c7ba109ccef3e59a6c24283fb2) Thanks [@vicb](https://github.com/vicb)! - fix(cloudflare): fix the node wrapper

- [#645](https://github.com/opennextjs/opennextjs-aws/pull/645) [`2202f36ce0f87357b249bd127cdd5e84d6deffd3`](https://github.com/opennextjs/opennextjs-aws/commit/2202f36ce0f87357b249bd127cdd5e84d6deffd3) Thanks [@vicb](https://github.com/vicb)! - refactor(cloudflare): rename the "cloudflare" wrapper to "cloudflare-edge"

- [#671](https://github.com/opennextjs/opennextjs-aws/pull/671) [`44392ba82990d43e16a614113d9e7d8e257e5bdd`](https://github.com/opennextjs/opennextjs-aws/commit/44392ba82990d43e16a614113d9e7d8e257e5bdd) Thanks [@davidjoy](https://github.com/davidjoy)! - fix: add audio/flac to commonBinaryMimeTypes

- [#660](https://github.com/opennextjs/opennextjs-aws/pull/660) [`4dea7ea2f5ffd1848e51502c88d2efcc1896bb8c`](https://github.com/opennextjs/opennextjs-aws/commit/4dea7ea2f5ffd1848e51502c88d2efcc1896bb8c) Thanks [@vicb](https://github.com/vicb)! - fix: partially reverts 644

- [#672](https://github.com/opennextjs/opennextjs-aws/pull/672) [`1ece6b479bb4e0309892ffbd1200870821a410c4`](https://github.com/opennextjs/opennextjs-aws/commit/1ece6b479bb4e0309892ffbd1200870821a410c4) Thanks [@alebelcor](https://github.com/alebelcor)! - fix(aws): add missing base path to data routes

- [#675](https://github.com/opennextjs/opennextjs-aws/pull/675) [`697681bf9ce25212ce4e2e94d886ca425428280d`](https://github.com/opennextjs/opennextjs-aws/commit/697681bf9ce25212ce4e2e94d886ca425428280d) Thanks [@sommeeeer](https://github.com/sommeeeer)! - Import correct loggers in proxyExternalRequest override

## 3.2.2

### Patch Changes

- [#617](https://github.com/opennextjs/opennextjs-aws/pull/617) [`6f798debb575b157acb2f5068658f95ace0fae50`](https://github.com/opennextjs/opennextjs-aws/commit/6f798debb575b157acb2f5068658f95ace0fae50) Thanks [@vicb](https://github.com/vicb)! - feat: add support for Next15 geolocation

- [#638](https://github.com/opennextjs/opennextjs-aws/pull/638) [`fe600ac6f5e513376cf233a5d2ce68affaa3aa5a`](https://github.com/opennextjs/opennextjs-aws/commit/fe600ac6f5e513376cf233a5d2ce68affaa3aa5a) Thanks [@vicb](https://github.com/vicb)! - fix(http): Set content-length only if body is present

  The body is undefined when using the edge converter and the method is GET or HEAD

- [#626](https://github.com/opennextjs/opennextjs-aws/pull/626) [`5f0cbc8feac9eec728c27bb3b7ff5c3f3bc26716`](https://github.com/opennextjs/opennextjs-aws/commit/5f0cbc8feac9eec728c27bb3b7ff5c3f3bc26716) Thanks [@conico974](https://github.com/conico974)! - add support for next/after
  It can also be used to emulate vercel request context (the waitUntil) for lib that may rely on it on serverless env. It needs this env variable EMULATE_VERCEL_REQUEST_CONTEXT to be set to be enabled

- [#632](https://github.com/opennextjs/opennextjs-aws/pull/632) [`8b51108d9aee7e5ed3027c1ceda99091b579951d`](https://github.com/opennextjs/opennextjs-aws/commit/8b51108d9aee7e5ed3027c1ceda99091b579951d) Thanks [@conico974](https://github.com/conico974)! - fix 304 incorrectly set as 200

- [#630](https://github.com/opennextjs/opennextjs-aws/pull/630) [`b999c4e9a38499680bed77ddeb94b62a3301c0fa`](https://github.com/opennextjs/opennextjs-aws/commit/b999c4e9a38499680bed77ddeb94b62a3301c0fa) Thanks [@conico974](https://github.com/conico974)! - Feat: Allow overriding the proxying for external rewrite

- [#633](https://github.com/opennextjs/opennextjs-aws/pull/633) [`ba84259d2e35e79a562a7e3f055e350a03c9d651`](https://github.com/opennextjs/opennextjs-aws/commit/ba84259d2e35e79a562a7e3f055e350a03c9d651) Thanks [@chanceaclark](https://github.com/chanceaclark)! - When copying over assets, check to see if favicon.ico is a file. In some cases favicon.ico is a folder that can contain a route handler.

## 3.2.1

### Patch Changes

- [#604](https://github.com/opennextjs/opennextjs-aws/pull/604) [`cf33973f3fbab73e77898fdd072a00a1f037257a`](https://github.com/opennextjs/opennextjs-aws/commit/cf33973f3fbab73e77898fdd072a00a1f037257a) Thanks [@vicb](https://github.com/vicb)! - fix(middleware): always compiles the middleware.

  Prior to this PR the middleware would only be compiled when a middleware.ts exists.

- [#603](https://github.com/opennextjs/opennextjs-aws/pull/603) [`77d87e7a870fad6afad022bf75aca18c8656c268`](https://github.com/opennextjs/opennextjs-aws/commit/77d87e7a870fad6afad022bf75aca18c8656c268) Thanks [@john-trieu-nguyen](https://github.com/john-trieu-nguyen)! - Fix redirect when containing "+" and decode values for URLSearchParams

- [#612](https://github.com/opennextjs/opennextjs-aws/pull/612) [`a43b82b4cb68889371ac8260aefef9e04eefb037`](https://github.com/opennextjs/opennextjs-aws/commit/a43b82b4cb68889371ac8260aefef9e04eefb037) Thanks [@vicb](https://github.com/vicb)! - feature(edge): add a way for convertTo to return a Request

- [#598](https://github.com/opennextjs/opennextjs-aws/pull/598) [`bfa1a8c4056bd691fb57617dd6287693e51071b4`](https://github.com/opennextjs/opennextjs-aws/commit/bfa1a8c4056bd691fb57617dd6287693e51071b4) Thanks [@conico974](https://github.com/conico974)! - Fix external redirect trailing

- [#601](https://github.com/opennextjs/opennextjs-aws/pull/601) [`5839217411012d1df2874d299daa977ba3701c2c`](https://github.com/opennextjs/opennextjs-aws/commit/5839217411012d1df2874d299daa977ba3701c2c) Thanks [@conico974](https://github.com/conico974)! - fix fetch cache for next 15

- [#613](https://github.com/opennextjs/opennextjs-aws/pull/613) [`dfc174d88b7bcc54eede09c98d9443dd84b93fd8`](https://github.com/opennextjs/opennextjs-aws/commit/dfc174d88b7bcc54eede09c98d9443dd84b93fd8) Thanks [@vicb](https://github.com/vicb)! - feat(middleware): add ability to force single build pass

## 3.2.0

### Minor Changes

- [#574](https://github.com/opennextjs/opennextjs-aws/pull/574) [`216e05c545d0bba680306ad1bad6057345232b88`](https://github.com/opennextjs/opennextjs-aws/commit/216e05c545d0bba680306ad1bad6057345232b88) Thanks [@conico974](https://github.com/conico974)! - Add a new option to install native dependencies on every lambda

- [#579](https://github.com/opennextjs/opennextjs-aws/pull/579) [`5f661b53675f3dc9bef8c05072be949c476328f3`](https://github.com/opennextjs/opennextjs-aws/commit/5f661b53675f3dc9bef8c05072be949c476328f3) Thanks [@conico974](https://github.com/conico974)! - Refactor overrides

### Patch Changes

- [#585](https://github.com/opennextjs/opennextjs-aws/pull/585) [`8f4b67a9f4c18ddfe31e1d90caf35bdb2d780163`](https://github.com/opennextjs/opennextjs-aws/commit/8f4b67a9f4c18ddfe31e1d90caf35bdb2d780163) Thanks [@alacroix](https://github.com/alacroix)! - Support i18n localeDetection with value false

- [#567](https://github.com/opennextjs/opennextjs-aws/pull/567) [`d6d4b8f83da47b7ec3b0e7b565c38567a3ff0742`](https://github.com/opennextjs/opennextjs-aws/commit/d6d4b8f83da47b7ec3b0e7b565c38567a3ff0742) Thanks [@sommeeeer](https://github.com/sommeeeer)! - Hides the x-opennext header from server requests when poweredByHeader is false in next config

- [#575](https://github.com/opennextjs/opennextjs-aws/pull/575) [`c8cf0fc50a6ef9ee406f2bd400666feef0a9179f`](https://github.com/opennextjs/opennextjs-aws/commit/c8cf0fc50a6ef9ee406f2bd400666feef0a9179f) Thanks [@zdenham](https://github.com/zdenham)! - Add protobuf to common binary formats

## 3.1.6

### Patch Changes

- [`ad513ef`](https://github.com/opennextjs/opennextjs-aws/commit/ad513efb8856ebdfbc11482537986abb0524ab75) Thanks [@thdxr](https://github.com/thdxr)! - remove extra binary in bin specification

## 3.1.5

### Patch Changes

- [#542](https://github.com/opennextjs/opennextjs-aws/pull/542) [`178ab2b`](https://github.com/opennextjs/opennextjs-aws/commit/178ab2b1c95701a5f20aec107acf1fe1c6e3d9be) Thanks [@conico974](https://github.com/conico974)! - Basic support for PPR

- [#555](https://github.com/opennextjs/opennextjs-aws/pull/555) [`a5fd42f`](https://github.com/opennextjs/opennextjs-aws/commit/a5fd42fa76a329cf79bba8a6af20f87481074e47) Thanks [@JackParn33](https://github.com/JackParn33)! - Fixes proxy handling of encoded request/responses, previously responses could be cut off.

## 3.1.4

### Patch Changes

- b5bfb5d: Fix response binary content handling
- 6b894df: lazily initialize lite client
- 8b576d9: fix content-length incorrectly set in proxyRequest
- 9fceedb: fix: fix basePath support for API routes
- 5cdbc9f: Update vulnerable path-to-regexp dependency
- 50703a3: Fix cloudflare env
  Fix an issue with cookies and the node wrapper
  Fix some issue with cookies being not properly set when set both in the routing layer and the route itself
  Added option for headers priority

## 3.1.3

### Patch Changes

- 4ec9265: fix middleware and headers matcher not working properly with i18n
- 4894974: Improve config validation
- 55a6bcc: fix incremental cache for next 15

## 3.1.2

### Patch Changes

- 1b87222: patch asyncStorage for ISR and fetch
- a7540fd: fix wrong locale in middleware
- b8bd2f0: fix \_\_import_unsupported being undefined

## 3.1.1

### Patch Changes

- 85af1ce: Fix node crashing when used without stream
- 2094c9b: fix issue with fetch cache for new page

## 3.1.0

### Minor Changes

- b88ae13: Replace InternalResult body from string to ReadableStream
- 0558bf6: Add an optional external cache

### Patch Changes

- c8d692b: fix missing polyfill URLPattern
- 1b91708: fix 404 when basePath is set
- 8ddb621: fix lambda streaming hanging after return

## 3.0.8

### Patch Changes

- 75857cf: fix middleware for next 15
- 1dd2b16: fix: Nx monorepo support
- 220be99: fix rewrite/redirect with i18n
- b93034d: Fix issues with revalidateTag/revalidatePath
- 59ff2ee: support next.config.ts

## 3.0.7

### Patch Changes

- 1a1441c: Add missing method from NextResponse for next 12
- b8ffa3a: add check for config and config.default
- ab0f8b2: [windows] Add Windows compatibility for the `resolve` ESBuild plugin
- 7beaf82: [windows] Add Windows compatibility for the `replacement` ESBuild plugin
- e2d0c7f: [windows] Specify the `file://` protocol when importing config on Windows

## 3.0.6

### Patch Changes

- 208f7ba: Fix incorrect redirects to different domains
- 7931bee: fix 404 handeling with i18n routes
- 579f9eb: Better support for cloudflare external middleware

## 3.0.5

### Patch Changes

- 8f1d2b4: Fix: dangling promises

## 3.0.4

### Patch Changes

- 5fc48d0: Fix some cache issue

## 3.0.3

### Patch Changes

- 71b3347: fix: look for required-server-files.json in outputPath
- 1524dd3: Perf: Add some new cache and queue options
- bc26e9a: Fix for readonly headers lambda@edge
- 6032493: Fix for lambda streaming on empty body
- 22e80d7: Fix env file not being copied in V3
- a46d3fc: fix 404 when no route match at all

## 3.0.2

### Patch Changes

- 61066fe: Fix polyfill for crypto in the middleware
- f83d636: Add support for 'deno' server functions
- 1b3c6fe: Fix static 404 and 500 in page router
- e98e014: Improve custom config support
- b3966d2: Fix duplicate cookies

## 3.0.1

### Patch Changes

- ff36f10: Fix next rewrites
- d5efc43: Fix next version check
- c2817fe: Handle partial failure in ISR revalidation
- 3b004dd: Fix for external middleware

## 3.0.0

### Major Changes

- b191ba3: OpenNext V3

  This is the V3 of OpenNext. It includes some breaking changes and cannot be used as a drop-in replacement for V2. If your IAC is using OpenNext V2, you will need to update it to use V3.

  If you are using OpenNext V2, please refer to the [migration guide](https://open-next.js.org/migration#from-opennext-v2) to upgrade to V3.

  ### New Features

  - Add support for function splitting
  - Add support for external middleware
  - Custom config file support : `open-next.config.ts`
  - Support for other deployment targets than lambda (Node.js, Docker and partial support for Cloudflare Workers)
  - Allow for customizing the outputs bundle :
    - Wrapper
    - Converter
    - Incremental Cache (Fetch cache and HTML/JSON/RSC cache)
    - Tag Cache
    - Queue (Used to trigger ISR revalidation)
    - Origin Resolver (Only for external middleware)
    - Image Loader (Only for image optimization)
    - Invoke function (For the warmer function)
  - Create an `open-next.output.json` file for easier integration with IAC tools

  ### Breaking Changes

  - Edge runtime don't work out of the box anymore. You need to deploy them on a separate function see [the config for more info](https://opennext.js.org/config)
  - Output directory structure has changed to support function splitting
  - Removed build arguments in favor of `open-next.config.ts`

  ### Internal Changes

  - Use OpenNextNodeResponse instead of ServerResponse (It uses transform stream to properly handle the stream)
  - Big refactor of the codebase to support function splitting
  - Added new plugins to support the new features and make the codebase more modular

## 2.3.9

### Patch Changes

- 5c80192: Fix incorrect 200 with wrong buildId for page router
- 2118ba2: Feat add a static etag for Image Optimization
- 6a3c69a: fix(edge): remove read-only and blacklisted headers from cloudfront response

## 2.3.8

### Patch Changes

- 8cfb801: fix(open-next): parse cookies when converting response to cloudfront

## 2.3.7

### Patch Changes

- 3235392: fix: prevent duplication of location header
- af2d3ce: Fix Image Optimization Support for Next@14.1.1

## 2.3.6

### Patch Changes

- f9b90b6: Security fix: sharp@0.33.2

## 2.3.5

### Patch Changes

- b9eefca: Fix Cache Support for Next@14.1.0
- c80f1be: Fix trailing slash redirect to external domain
- 186e28f: fix(open-next): correctly set cache control for html pages

## 2.3.4

### Patch Changes

- e773e67: try to match errors, fallback to raw key/value pair
- 83b0838: add support for bun lockfile
- bbf9b30: use dynamic import handler for monorepo entrypoint
- fd90b26: Changes encoding on cache.body for binary data

## 2.3.3

### Patch Changes

- abeb9cd: Setting the right tag values for fetch cache (#304); Fix getHeader crash external rewrites (#321); Added --package-json option to specify package json path (#322); Change querystring format for multi value parameters (#320);Fix tags cache (#317);Fix skip trailing slash redirect (#323)

## 2.3.2

### Patch Changes

- 4be2ac8: Reduce AWS S3 warning logs; add maxAttempts config to AWS SDK call

## 2.3.1

### Patch Changes

- 95bf402: Display sharp installation log on failure
- 1ed5ffd: Print plugin info in debug mode
- 1d83dab: Handle .map files during bundling cache assets

## 2.3.0

### Minor Changes

- 22e3e47: Fix inconsistencies with swr and isr (#289)

  Exclude manifest.json, robots.txt and sitemap.xml from routing matcher (#287)

  Feature/rewrite with query string (#281)

  Double chunk DDB batch writes to not overwhelm DDB on load (#293)

  fix: copy favicon.ico from app dir (#301)

  fix: XML Malformed Error DeleteObjectsCommand (#300)

  Fix external rewrite (#299)

  Perf Reduce s3 calls (#295)

## 2.2.4

### Patch Changes

- e3f67da: Fix 404 on index page; passthrough headers via middleware redirect; fix trailingSlash causing infinite loop

## 2.2.3

### Patch Changes

- 2d9e538: Make package path available at runtime
- 83ed943: Add OpenNext version header only in debug mode

## 2.2.2

### Patch Changes

- 68ae99a: Fix trailing slash; Fix cookies in next-config; Allow custom sharp version

## 2.2.1

### Patch Changes

- 4158d4f: Fix memory leak from too many files opened; add opt-out flags for app and pages cache revalidation

## 2.2.0

### Minor Changes

- 02bd7de: Streaming and cache revalidation

## 2.1.5

### Patch Changes

- 2ae2a1b: Fix windows image optimization build

## 2.1.4

### Patch Changes

- 29c54a4: Fix 2.1.3 cookie parsing with Expires prop

## 2.1.3

### Patch Changes

- 880973f: Set cookies properly in APIGateway response. Fixes #224

## 2.1.2

### Patch Changes

- 002b0f2: #219: fix window sharp command crash; #220: fix crash when cache-control is an array; #221: fix crash when cookies are missing from edge

## 2.1.1

### Patch Changes

- 10b0e55: Adds custom build-output-path and app-path arguments; fix custom swr header

## 2.1.0

### Minor Changes

- 67f3dcb: Support Nextjs 13.4.13+

## 2.0.5

### Patch Changes

- ffb2cfd: Server: fix missing react/jsx-runtime for require-hooks

## 2.0.4

### Patch Changes

- a468add: Fix missing HTML files for non blocking fallback pages

## 2.0.3

### Patch Changes

- 1bcb37b: server: add OpenNext response header to track version

## 2.0.2

### Patch Changes

- 22e8f70: ISR: support "notFound" and "redirect" in getStaticProps
- d6db51f: revalidation: fix ISR revalidation for rewritten URL
- b5a4c0c: Response: setHeader() and writeHead() return "this"

## 2.0.1

### Patch Changes

- bbd31b3: server: hash message dedup id

## 2.0.0

### Major Changes

- 855cf92: Improved ISR support

## 1.4.0

### Minor Changes

- 2df80cc: Support invoking OpenNext programmatically

### Patch Changes

- 194b389: Print Next.js version in build log
- ef30f3c: Allow custom build command
- 34b5298: Export dist folder

## 1.3.8

### Patch Changes

- e16aff7: npm publish root directory

## 1.3.7

### Patch Changes

- 2c2f6b9: server: fix react resolution for group routes

## 1.3.6

### Patch Changes

- 33460c3: server: Fix react dependencies resolution

## 1.3.5

### Patch Changes

- 19d9f95: server: use require() to resolve next/package.json

## 1.3.4

### Patch Changes

- 7a4b8d0: warmer: use debugger for logging
- 33dab58: server: do not override default alias for older Next.js versions

## 1.3.3

### Patch Changes

- c353984: server: handle duplicate API Gateway REST API query string

## 1.3.2

### Patch Changes

- b701d51: server: handle API Gateway REST API event without multiValueHeaders
- e330412: server: use node_modules React for Pages and prebundled for App

## 1.3.1

### Patch Changes

- 4bd2009: server: support ArrayBuffer response

## 1.3.0

### Minor Changes

- d03a8c5: Add ability to warm server function

## 1.2.1

### Patch Changes

- 54ce502: Set `__NEXT_PRIVATE_PREBUNDLED_REACT` to use prebundled React

## 1.2.0

### Minor Changes

- 935544a: Add support for NextRequest geolocation

### Patch Changes

- 0a4b952: Store public file posix path on Windows

## 1.1.0

### Minor Changes

- 7fb6116: Add option to minimize server bundle size

### Patch Changes

- 43d2370: Set "x-forwarded-host" as NextServer "host"
- fe6740b: Example: add NextAuth example

## 1.0.0

### Major Changes

- a7a279a: Document deployment options

### Patch Changes

- aaf4e71: Fix server function handler import path building on Windows

## 0.9.3

### Patch Changes

- a574834: Support API Gateway REST API event
- 81dbb69: Support Next.js apps without "public" folder

## 0.9.2

### Patch Changes

- ea0ab0c: Fix requesting public files returns 404
- 0f56b91: Add strict checking to detect public file request

## 0.9.1

### Patch Changes

- 0dadccb: Set default NODE_ENV to production

## 0.9.0

### Minor Changes

- 787c1b2: Support Next.js 404 pages

### Patch Changes

- 6395849: Fix "Cannot find package 'next'"

## 0.8.2

### Patch Changes

- e5b5204: Handle `next build` error

## 0.8.1

### Patch Changes

- bdd29d1: Fix spawn error on Windows

## 0.8.0

### Minor Changes

- 5a4455e: Add support for running server with Lambda@Edge

### Patch Changes

- 5a4455e: Server: handle undefined response status code
- 5a4455e: Turn on inline sourcemap when OPEN_NEXT_DEBUG is set
- 5a4455e: Remove minimal mode
