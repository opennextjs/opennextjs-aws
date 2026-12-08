---
"@opennextjs/aws": patch
---

fix: apply every matching afterFiles and fallback rewrite

`afterFiles` and `fallback` rewrites stopped at the first match, so a rule whose destination matched a later rule in the same phase was never applied. Next.js keeps evaluating the rules of a phase in order and stops as soon as the rewritten path resolves to a public file, `/_next/image`, a static route or a dynamic route. `beforeFiles` chains unconditionally, as before.
