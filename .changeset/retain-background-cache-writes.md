---
"@opennextjs/aws": patch
---

fix: keep the runtime alive while a background render writes to the incremental cache

After serving a stale fallback shell, a streaming function could finish before saving the regenerated page and its cache tags. OpenNext now registers the write with the wrapper's `waitUntil` when available.
