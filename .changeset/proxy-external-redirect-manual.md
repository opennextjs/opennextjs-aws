---
"@opennextjs/aws": patch
---

fix: return the redirect of an external rewrite instead of following it

When a `rewrites` destination points to an external URL that answers with a redirect (301, 302, 303, 307 or 308), the `fetch` proxy followed the redirect itself and returned the final page under the original URL. Like Next.js, the redirect status and its `location` header are now passed to the client, which follows it.
