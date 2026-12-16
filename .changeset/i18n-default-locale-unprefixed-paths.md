---
"@opennextjs/aws": patch
---

fix: route a path without a locale with the default locale

With i18n, a path without a locale (e.g. `/pricing`) is now routed with the domain default locale or `i18n.defaultLocale`, as in Next.js 15 and 16.
