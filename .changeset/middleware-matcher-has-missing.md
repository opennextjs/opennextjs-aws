---
"@opennextjs/aws": patch
---

fix: evaluate `has` and `missing` conditions on middleware matchers

`getMiddlewareMatch` previously kept only `regexp` from each matcher entry, so `has` and `missing` conditions configured in `middleware.ts` / `proxy.ts` (`config.matcher`) were ignored at runtime.

- Middleware and proxy matchers now evaluate `has` and `missing` conditions (`query`, `header`, `cookie`, `host`) before invoking middleware, skipping execution when the conditions do not match.
- Repeated query parameters are checked across every value to match Next.js middleware matcher semantics (so a duplicate query key cannot bypass a `has` or `missing` guard).
