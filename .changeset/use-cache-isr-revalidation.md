---
"@opennextjs/aws": patch
---

fix: keep the `use cache` and `unstable_cache` entries during an ISR revalidation

The background revalidation of an ISR page regenerated every `use cache` entry of the page, not only the expired ones:

- with Next.js 16.2 and later,
- with webpack, when `use cache` is bundled in the page instead of a shared chunk.

It also regenerated every `unstable_cache` entry with webpack, when `unstable_cache` is bundled in the page instead of a shared chunk.
