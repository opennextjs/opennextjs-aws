---
"@opennextjs/aws": patch
---

fix: respect `headersAndCookiesPriority` on cache-interception results

With `dangerous.enableCacheInterception`, `next.config` and middleware headers always overwrote the headers of the cached response, ignoring `headersAndCookiesPriority: () => "handler"`. The option is now honored, as it already was on the server path, and receives the same event (including the middleware response headers).

`set-cookie` headers from the middleware and `next.config` are now merged with the cached cookies instead of replacing them.
