---
"@opennextjs/aws": patch
---

fix: regenerate a stale fallback shell through the revalidation queue

With `cacheComponents`, a path outside `generateStaticParams` is served from the fallback shell of the route. A stale shell is now served as is and regenerated through the revalidation queue, like a stale page, instead of in the server function that served it:

- With the buffered `aws-lambda` wrapper, the response that serves the stale shell no longer waits for the regeneration.
- The regeneration is deduplicated: the paths served from the same stale shell share one message.
- A regeneration that does not store the shell fails and is retried.

The queued request is the requested path with `_opennext_fallback=1`, honored only on a verified ISR revalidation request. The revalidation function only counts it as a success when the response has `x-opennext-fallback-revalidated: 1`, so a message handled by an older server, which revalidates the path instead, is retried.
