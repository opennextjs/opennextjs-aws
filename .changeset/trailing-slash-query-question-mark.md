---
"@opennextjs/aws": patch
---

fix: keep the whole query when the trailing slash redirect adds a `/`

With `trailingSlash: true`, a request such as `/page?next=/a?b=1` was redirected to `/page/?next=/a`: everything after a second `?` in the query was dropped. The redirect now splits the URL on the first `?` only, like the redirect that removes the trailing slash.
