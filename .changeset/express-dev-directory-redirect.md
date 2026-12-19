---
"@opennextjs/aws": patch
---

fix: do not redirect directories of assets in the `express-dev` wrapper

With a `basePath` and no `trailingSlash`, the home page was redirected forever between `/base` and `/base/`. The same happened to a page with the same path as a `public` folder.
