---
"@opennextjs/aws": patch
---

fix: read the request cookies correctly with the `aws-apigw-v1`, `aws-apigw-v2` and `aws-cloudfront` converters

With these converters, the cookie `has`/`missing` conditions and the `NEXT_LOCALE` cookie now work as they do with `next start`. With `aws-apigw-v1` and `aws-cloudfront`, a request sending its cookies in several `Cookie` headers no longer loses some of them.
