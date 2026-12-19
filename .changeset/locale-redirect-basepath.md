---
"@opennextjs/aws": patch
---

fix: redirect the `basePath` root to the preferred locale

With `i18n` and a `basePath`, `/base` was served with the default locale. It is now redirected to the locale from the `NEXT_LOCALE` cookie or the `Accept-Language` header, as `/` is without a `basePath` and as Next.js does.
