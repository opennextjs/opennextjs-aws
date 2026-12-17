---
"@opennextjs/aws": patch
---

fix: set the cache-control header of fully static pages with a `basePath`, `trailingSlash` or i18n

The header was missing for every page under a `basePath` and for every page with `trailingSlash: true`.

- Paths outside of the `basePath` do not get the header.
- Error pages requested directly (`<basePath>/404`, `/en/500`, ...) get the error pages header.
- With i18n locale detection, the root (`/` or `<basePath>`) does not get the header, its response depends on the visitor preferred locale.
- Redirects and middleware responses do not get the header when streaming, as they already did not without streaming.
