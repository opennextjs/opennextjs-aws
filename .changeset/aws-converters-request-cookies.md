---
"@opennextjs/aws": patch
---

fix: parse request cookies from the cookie header in the AWS converters

The `aws-cloudfront`, `aws-apigw-v1` and `aws-apigw-v2` converters now join the request cookies into one `cookie` header and parse it with the `cookie` package, like the `node` and `edge` converters. The first value of a duplicate cookie wins, like in Next.js. Cookie `has`/`missing` conditions and the `NEXT_LOCALE` cookie now work with these converters.
