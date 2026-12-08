---
"@opennextjs/aws": patch
---

fix: revalidate a stale PPR page in the background

A page with a static shell and a postponed part was served stale forever once its entry was stale, after `revalidateTag(tag, "max")` or once the `revalidate` time of a `cacheLife` had elapsed.

Next.js only sets `x-nextjs-cache` on responses without a postponed part, so a resumed PPR page never reported `STALE` and no revalidation was queued. The revalidation is now queued whenever Next.js serves a stale entry, whatever the headers of the response.
