---
"@opennextjs/aws": patch
---

chore: update `@node-minify/core` and `@node-minify/terser` to 11.1

`@node-minify/terser` 10.5 pins `terser@5.46.0`, which `npm audit` reports as GHSA-6jpm-p5cq-9q44. Version 11.1 uses `terser@5.51.4`. node-minify 11 needs Node 22 or later to build.
