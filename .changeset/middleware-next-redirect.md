---
"@opennextjs/aws": patch
---

fix: redirect when a middleware `next()` or internal rewrite response has a redirect status and a `location` header

Next.js ends routing with a redirect in that case, OpenNext was continuing to route the request instead.
