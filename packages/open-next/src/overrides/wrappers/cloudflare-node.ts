import type {
  InternalEvent,
  InternalResult,
  StreamCreator,
} from "types/open-next";
import type { Wrapper, WrapperHandler } from "types/overrides";

import { type Readable, Writable } from "node:stream";

// Response with null body status (101, 204, 205, or 304) cannot have a body.
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

const handler: WrapperHandler<InternalEvent, InternalResult> =
  async (handler, converter) =>
  async (
    request: Request,
    env: Record<string, string>,
    ctx: any,
    abortSignal: AbortSignal,
  ): Promise<Response> => {
    globalThis.process = process;
    // Set the environment variables
    // Cloudflare suggests to not override the process.env object but instead apply the values to it
    for (const [key, value] of Object.entries(env)) {
      if (typeof value === "string") {
        process.env[key] = value;
      }
    }

    const internalEvent = await converter.convertFrom(request);
    const url = new URL(request.url);

    // writeHeaders resolves this once Next has chosen status/headers; the body is
    // streamed later through the Writable returned from streamCreator.
    let resolveResponse!: (response: Response) => void;
    const promiseResponse = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });

    const streamCreator: StreamCreator = {
      writeHeaders(prelude: {
        statusCode: number;
        cookies: string[];
        headers: Record<string, string>;
      }): Writable {
        const { statusCode, cookies, headers } = prelude;

        const responseHeaders = new Headers(headers);
        for (const cookie of cookies) {
          responseHeaders.append("Set-Cookie", cookie);
        }

        // TODO(vicb): this is a workaround to make PPR work with `wrangler dev`
        // See https://github.com/cloudflare/workers-sdk/issues/8004
        if (url.hostname === "localhost") {
          responseHeaders.set("Content-Encoding", "identity");
        }

        // Optimize: skip ReadableStream creation for null body statuses
        if (NULL_BODY_STATUSES.has(statusCode)) {
          const response = new Response(null, {
            status: statusCode,
            headers: responseHeaders,
          });
          resolveResponse(response);

          // Return a no-op Writable that discards all data
          return new Writable({
            write(chunk, encoding, callback) {
              callback();
            },
          });
        }

        // Bridge the Node.js `Writable` handed to Next.js and the Web
        // `ReadableStream` used as the `Response` body.
        //
        // Backpressure: a Node.js `Writable` only lets the next chunk in once
        // the `callback` of `write()` is called. Calling it right away (as this
        // wrapper used to do) tells Next.js that every chunk is consumed
        // immediately: a route handler streaming a large body then reads its
        // whole source into the stream queue, faster than the client downloads
        // it, until the Worker exceeds its memory limit.
        //
        // Instead, `write()` enqueues the chunk and holds its callback while the
        // `ReadableStream` queue is full (`desiredSize <= 0`, the default
        // `highWaterMark` is one chunk). The runtime calls `pull()` once the
        // client has read the queued chunk; `pull()` then calls the held callback
        // and Node.js writes the next chunk. At most one chunk is queued here,
        // whatever the size of the body.
        //
        // Cancellation: when the client goes away, the runtime calls `cancel()`.
        // The held callback is failed and the producer piped into this
        // `Writable` (the `OpenNextNodeResponse`) is destroyed, so that Next.js
        // stops rendering instead of waiting for a callback that never comes.
        let controller: ReadableStreamDefaultController<Uint8Array>;
        // Set once the `ReadableStream` is closed, errored or canceled: it can no
        // longer take a chunk.
        let controllerClosed = false;
        // The stream piped into the bridge, see the "pipe" listener below.
        let producer: Readable | undefined;
        // Set once the whole body has been written (`final()`): the producer
        // has ended and must not be destroyed.
        let completed = false;
        // Why the bridge was torn down, reported to later writes.
        let destructionError: Error | undefined;
        // The callback of the last `write()`, held while the queue is full.
        let heldWriteCallback:
          | ((error?: Error | null | undefined) => void)
          | undefined;

        // Calls the held write callback, if any. Without `error`, Node.js
        // considers the chunk written and passes the next one to `write()`.
        const releaseHeldWrite = (error?: Error | null) => {
          const callback = heldWriteCallback;
          heldWriteCallback = undefined;
          callback?.(error);
        };

        const destroyProducer = () => {
          if (!completed && producer && !producer.destroyed) {
            producer.destroy();
          }
        };

        const closeController = () => {
          if (controllerClosed) {
            return;
          }
          controllerClosed = true;
          try {
            controller.close();
          } catch {
            // The Web stream may already have been closed by its consumer.
          }
        };

        const errorController = (error: Error) => {
          if (controllerClosed) {
            return;
          }
          controllerClosed = true;
          try {
            controller.error(error);
          } catch {
            // The Web stream may already have been closed by its consumer.
          }
        };

        const normalizeError = (reason: unknown) =>
          reason == null
            ? undefined
            : reason instanceof Error
              ? reason
              : new Error(String(reason));

        const readable = new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
          },
          // Called by the runtime when the queue has room again, i.e. once the
          // client has read the queued chunk: let Node.js write the next one.
          pull() {
            releaseHeldWrite();
          },
          // Called when the client goes away (the response body is canceled).
          cancel(reason) {
            controllerClosed = true;
            destructionError = normalizeError(reason);
            // Stop the producer: nobody reads what it would still render.
            destroyProducer();
            // Fails the held write callback, see `destroy()` below.
            bridge.destroy();
          },
        });

        const response = new Response(readable, {
          status: statusCode,
          headers: responseHeaders,
        });
        resolveResponse(response);

        const bridge = new Writable({
          // `write()` returns `false` as soon as a chunk is pending, so that a
          // producer piped into the bridge pauses instead of buffering here.
          highWaterMark: 1,
          write(chunk, encoding, callback) {
            if (controllerClosed) {
              callback(
                destructionError ?? new Error("Response stream is closed"),
              );
              return;
            }
            try {
              controller.enqueue(chunk);
            } catch (e: any) {
              callback(e);
              return;
            }
            // The chunk went straight to a pending read, or the queue still
            // has room: accept the next chunk right away.
            if ((controller.desiredSize ?? 0) > 0) {
              callback();
              return;
            }
            // The queue is full: hold the callback until `pull()` is called.
            // Node.js does not call `write()` again until then.
            heldWriteCallback = callback;
          },
          final(callback) {
            completed = true;
            closeController();
            callback();
          },
          destroy(error, callback) {
            destroyProducer();
            // Never leave a write callback pending on a destroyed bridge.
            releaseHeldWrite(error);
            if (error) {
              destructionError = error;
              errorController(error);
            } else {
              closeController();
            }
            callback(error);
          },
        });

        // `pipe()` emits "pipe" with the source stream. Keep it so that
        // canceling the response also stops the producer.
        bridge.on("pipe", (source: Readable) => {
          producer = source;
          if (bridge.destroyed) {
            destroyProducer();
          }
        });

        return bridge;
      },
      // This is for passing along the original abort signal from the initial Request you retrieve in your worker
      // Ensures that the response we pass to NextServer is aborted if the request is aborted
      // By doing this `request.signal.onabort` will work in route handlers
      abortSignal: abortSignal,
      // There is no need to retain the chunks that were pushed to the response stream.
      retainChunks: false,
    };

    ctx.waitUntil(
      handler(internalEvent, {
        streamCreator,
        waitUntil: ctx.waitUntil.bind(ctx),
      }),
    );

    return promiseResponse;
  };

export default {
  wrapper: handler,
  name: "cloudflare-node",
  supportStreaming: true,
} satisfies Wrapper;
