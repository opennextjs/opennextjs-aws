---
"@opennextjs/aws": patch
---

fix: keep every `Set-Cookie` header set by the `headers()` of `next.config`

When several `Set-Cookie` headers matched a request, only the last one was sent. They are now all sent, in order, as in Next.js.
