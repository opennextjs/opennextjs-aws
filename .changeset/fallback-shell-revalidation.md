---
"@opennextjs/aws": patch
---

fix: regenerate a stale fallback shell in the background

With `cacheComponents`, a path outside `generateStaticParams` is served from the fallback shell of the route. Once the shell was stale, it was served until it expired. Next.js now regenerates it in the background, as with `next start`.

The regeneration runs in the server function instead of going through the revalidation queue:

- With the buffered `aws-lambda` wrapper, the response that serves the stale shell waits for the regeneration to finish, as with `after()`. The streaming wrappers don't wait.
- The regeneration is not deduplicated across instances: each instance that serves the stale shell while it is being regenerated regenerates it too.
