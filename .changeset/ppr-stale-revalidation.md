---
"@opennextjs/aws": patch
---

fix: revalidate a stale PPR page in the background

A page with a static shell and a postponed part was served stale forever once its entry was stale, after `revalidateTag(tag, "max")` or once the `revalidate` time of a `cacheLife` had elapsed.

- Queue the revalidation whenever Next.js serves a stale entry, even when `x-nextjs-cache` is omitted on a response with a postponed part.
- Treat `HEAD` revalidation responses with `x-nextjs-postponed: 1` (and no `x-nextjs-cache`) as successful in the revalidate adapter so SQS does not retry them.
- Repeated `revalidateTag(tag, "max")` calls on the same page within 5 minutes are no longer dropped by SQS FIFO deduplication.
