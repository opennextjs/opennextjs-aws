---
"@opennextjs/aws": patch
---

fix: use the canonical pathname for data requests and file-like paths with `trailingSlash`

With `trailingSlash: true`:

- A data request (`/_next/data/<buildId>/<path>.json`) is now routed with the pathname of its route, including the trailing slash, as in Next.js.
- A path whose last segment looks like a file (e.g. `/docs/v1.2/`) is now redirected to remove the trailing slash. A file name uses the same definition as Next.js (e.g. `/a~.txt` no longer gets a trailing slash), and ISR revalidations and forwarded Server Actions target such paths without a trailing slash.

Without `trailingSlash`, the data request for the index page with a `basePath` (`<basePath>/_next/data/<buildId>/index.json`) is no longer redirected to the page.
