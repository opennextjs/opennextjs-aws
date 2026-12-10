---
"@opennextjs/aws": patch
---

fix: ignore a malformed `Accept-Language` header instead of failing the request

With locale detection on, a header the parser rejects (e.g. `en-US,en;q=0.9;q=0.9`) threw and the request failed with a 500. Like Next.js, the header is now ignored and the locale comes from the domain, the `NEXT_LOCALE` cookie or the default locale.
