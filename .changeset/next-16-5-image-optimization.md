---
"@opennextjs/aws": patch
---

fix: support Next.js 16.5 in the image optimization function

The `@next/safe-image-optimization` package is no longer bundled, which fixes the build. The function still uses `sharp`; `experimental.imgOptSafeMode` is not supported.
The calls to `fetchInternalImage` and `imageOptimizer` are updated for their new Next.js 16.5 signatures.
