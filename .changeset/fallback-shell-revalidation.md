---
"@opennextjs/aws": patch
---

fix: regenerate a stale fallback shell in the background

With `cacheComponents`, a path outside `generateStaticParams` is served from the fallback shell of the route. Once the shell was stale, it was served until it expired. Next.js now regenerates it in the background, as with `next start`.
