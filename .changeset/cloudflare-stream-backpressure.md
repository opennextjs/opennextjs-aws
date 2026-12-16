---
"@opennextjs/aws": patch
---

fix: apply backpressure to the response body in the `cloudflare-node` wrapper

The `cloudflare-node` wrapper accepted every chunk of the response body as soon as it was written, whether or not the client had read it. A route handler streaming a large body (i.e. a file from R2) to a slower client was read into memory ahead of the client, and the Worker failed with "Worker exceeded memory limit".

The wrapper now holds each write until the client has read the previous chunk, so memory stays bounded whatever the size of the body. When the client disconnects, the response is destroyed and Next.js stops writing.
