---
"@opennextjs/aws": patch
---

fix: keep query parameters named like `Object.prototype` members (e.g. `?constructor=a` or `?toString=1`)

The query parsed from a request treated such a name as a duplicate of an earlier parameter and stored the inherited function in the value, and `__proto__` replaced the query prototype.
