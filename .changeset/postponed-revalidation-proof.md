---
"@opennextjs/aws": patch
---

fix: only count a postponed revalidation response as a success when the page was revalidated

Next.js omits `x-nextjs-cache` on a response with a postponed (PPR) part, so the revalidation queue accepted any `x-nextjs-postponed: 1` response as a success, even when the page was served from the cache without being regenerated (e.g. with a wrong preview mode id after a blue/green deploy).

The server now sets `x-opennext-revalidated: 1` on the response to an ISR revalidation request (one that sent the preview mode id), and the revalidation function requires it for postponed responses. During an upgrade, a revalidation function from this version in front of an older server rejects PPR revalidations until the server is updated (SQS retries them).
