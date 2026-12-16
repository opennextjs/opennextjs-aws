---
"@opennextjs/aws": patch
---

fix: keep a private `Cache-Control` set by a page or route over the middleware and `next.config` headers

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
