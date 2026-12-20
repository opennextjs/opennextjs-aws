---
"@opennextjs/aws": patch
---

fix: invalidate the `index.json` data URL of the root page with the `cloudfront` CDN invalidation

`res.revalidate("/")` in the Pages Router invalidated `/_next/data/<buildId>/.json*` instead of `/_next/data/<buildId>/index.json*`, so CloudFront kept serving the stale data of the root page to client side navigations.
