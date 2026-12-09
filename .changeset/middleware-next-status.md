---
"@opennextjs/aws": patch
---

fix: keep the status code of a `NextResponse.next()` middleware response

A middleware returning `NextResponse.next({ status: 404 })` served the page with a `200`, because the middleware status was only kept for a rewrite. Next.js keeps it, so a non-200 status set with `NextResponse.next()` is now applied to the response as well.
