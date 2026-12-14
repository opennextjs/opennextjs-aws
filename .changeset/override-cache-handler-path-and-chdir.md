---
"@opennextjs/aws": patch
---

refactor: wrap the cache handler paths and the server working directory in `//#override` blocks

The `require.resolve` of the cache handlers in `core/util` and the `process.chdir` in `setNextjsServerWorkingDirectory` are now in the `cacheHandlerPaths` and `setNextjsServerWorkingDirectory` override blocks.

Runtimes that can not resolve files or change directory, such as Cloudflare Workers, can now replace or delete them with `openNextReplacementPlugin` instead of patching the bundled output. The default behavior is unchanged.
