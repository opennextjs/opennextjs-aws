---
"@opennextjs/aws": patch
---

fix: keep the `fetch` and `unstable_cache` entries during an ISR revalidation with Next.js 16.5

Next.js 16.5 moved the on-demand revalidation check from the `fetch` and `unstable_cache` call sites to `IncrementalCache#get`, which the `patch-*-for-isr` patches did not cover. Every ISR revalidation regenerated those entries.
