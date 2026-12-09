---
"@opennextjs/aws": patch
---

fix: require the preview mode id to treat a request as an ISR revalidation

A request was treated as an ISR revalidation when it sent `x-isr: 1`, which any client can do. Such a request did not queue the revalidation of a stale page. `x-prerender-revalidate` must now also match the preview mode id, as already required to bypass the middleware.
