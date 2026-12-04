---
"@opennextjs/aws": patch
---

fix: serve the 404 page for the paths that a `fallback: false` route does not prerender with a `basePath`

With a `basePath`, the paths that a `fallback: false` route (or a `dynamicParams = false` page) does not prerender were rendered instead of being sent to the 404 page.
