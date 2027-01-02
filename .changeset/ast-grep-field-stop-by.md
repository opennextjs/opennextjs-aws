---
"@opennextjs/aws": patch
---

fix: make the background revalidation patch rule valid on `@ast-grep/napi` 0.51.5

ast-grep 0.51.5 rejects a relational rule that combines `field` with `stopBy: end`. The search for the on-demand revalidation check is now nested under the `condition` field, which matches the same code and is valid on earlier versions too.
