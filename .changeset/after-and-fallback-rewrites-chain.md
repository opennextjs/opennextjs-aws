---
"@opennextjs/aws": patch
---

fix: apply every matching afterFiles and fallback rewrite

`afterFiles` and `fallback` rewrites stopped at the first matching rule, so a rule whose destination matched a later rule was never applied. Like Next.js, the rules are now evaluated in order, each one against the result of the previous one, until the path resolves to a public file, `/_next/image`, a page or an API route.

A path that a `fallback: false` page does not pregenerate does not stop the evaluation, so a later `afterFiles` or `fallback` rule can still match it. This now also works when the path has a trailing slash or a locale.
