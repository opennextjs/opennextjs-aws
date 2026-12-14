---
"@opennextjs/aws": patch
---

fix: set the cache-control header of fully static pages with a `basePath`, `trailingSlash` or i18n

The header was missing for every page under a `basePath`, for every page with `trailingSlash: true`, and for the home page with i18n.
Paths outside of the `basePath` do not get the header, and `<basePath>/404` and `<basePath>/500` get the error pages header.
