---
"@opennextjs/aws": minor
---

fix: serve cached 404 pages when `getStaticProps` returns `notFound: true`

Previously, Pages Router routes returning `{ notFound: true }` from `getStaticProps` were not cached, causing every repeat request to re-run `getStaticProps` and `fallback: true` routes to serve the fallback shell instead of a 404. These 404 responses are now cached and revalidated like with `next start`.

Note for custom incremental cache overrides: these entries are stored with a new `type: "notFound"`. Overrides that only store and return the value as-is need no change, overrides that inspect the entry `type` should handle it.
