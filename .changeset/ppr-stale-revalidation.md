---
"@opennextjs/aws": patch
---

fix: revalidate a stale PPR page in the background

After `revalidateTag(tag, "max")`, a page with a static shell and a postponed part was served stale forever.

Next.js only sets `x-nextjs-cache` on responses without a postponed part, so a resumed PPR page never reported `STALE` and no revalidation was queued. The revalidation is now also queued when the page entry is stale by tag.
