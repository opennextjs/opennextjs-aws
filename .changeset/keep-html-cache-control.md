---
"@opennextjs/aws": patch
---

fix: keep a user-provided `Cache-Control` on static HTML pages

A public `Cache-Control` set by the middleware or `next.config` `headers()` on a static HTML page, e.g. `public, s-maxage=60`, was replaced by the one-year CDN policy (`public, max-age=0, s-maxage=31536000, must-revalidate`).
The policy is now only set when the response has no `Cache-Control`.
