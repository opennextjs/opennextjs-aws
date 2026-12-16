import { Readable, type Writable } from "node:stream";
import { finished } from "node:stream/promises";

import { OpenNextNodeResponse } from "@opennextjs/aws/http/openNextResponse.js";
import cloudflareNode from "@opennextjs/aws/overrides/wrappers/cloudflare-node.js";
import type {
  InternalEvent,
  InternalResult,
  StreamCreator,
} from "@opennextjs/aws/types/open-next.js";
import type {
  Converter,
  OpenNextHandler,
} from "@opennextjs/aws/types/overrides.js";

const event: InternalEvent = {
  type: "core",
  method: "GET",
  rawPath: "/",
  url: "https://example.com/",
  body: Buffer.alloc(0),
  headers: {},
  query: {},
  cookies: {},
  remoteAddress: "::1",
};

const emptyResult: InternalResult = {
  type: "core",
  statusCode: 200,
  headers: {},
  body: new ReadableStream(),
  isBase64Encoded: false,
};

const converter = {
  name: "test",
  convertFrom: async () => event,
  convertTo: async () => undefined,
} satisfies Converter;

/**
 * Waits for one turn of the event loop.
 *
 * The tests count event loop turns rather than wall-clock time, so that they do not depend on
 * the load of the machine running them.
 */
function nextTurn() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

async function turns(count: number) {
  for (let i = 0; i < count; i++) {
    await nextTurn();
  }
}

async function waitFor(predicate: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) {
      return;
    }
    await nextTurn();
  }
  throw new Error("Condition not met after 100 event loop turns");
}

/**
 * Creates a source that counts the chunks it produced.
 *
 * @param total Number of chunks to produce
 * @param chunkSize Size of each chunk in bytes, the first byte is the index of the chunk
 */
function createProducer(total: number, chunkSize = 1) {
  let produced = 0;
  let destroyedWith: Error | null | undefined;
  const producer = new Readable({
    highWaterMark: 1,
    read() {
      if (produced >= total) {
        this.push(null);
        return;
      }
      const chunk = Buffer.alloc(chunkSize);
      chunk[0] = produced++;
      this.push(chunk);
    },
    destroy(error, callback) {
      destroyedWith = error;
      callback(error);
    },
  });

  return {
    producer,
    get produced() {
      return produced;
    },
    get destroyedWith() {
      return destroyedWith;
    },
  };
}

/**
 * Runs a request through the wrapper.
 *
 * @param handle Writes the response using the stream creator of the wrapper
 * @returns The `Response` returned by the Worker and the promise of the handler
 */
async function invoke(
  handle: (streamCreator: StreamCreator) => Promise<InternalResult>,
) {
  let handlerPromise: Promise<InternalResult> | undefined;
  const handler: OpenNextHandler = async (_event, options) => {
    if (!options?.streamCreator) {
      throw new Error("Missing stream creator");
    }
    return handle(options.streamCreator);
  };

  const wrapped = await cloudflareNode.wrapper(handler, converter);
  const response = await wrapped(
    new Request("https://example.com/"),
    {},
    {
      waitUntil(promise: Promise<InternalResult>) {
        handlerPromise = promise;
        promise.catch(() => {});
      },
    },
    new AbortController().signal,
  );

  if (!handlerPromise) {
    throw new Error("Wrapper did not call the handler");
  }

  return { response, handlerPromise };
}

/**
 * Pipes `producer` into the writable returned by the wrapper.
 */
async function startResponse(producer: Readable) {
  let destination: Writable | undefined;
  const { response, handlerPromise } = await invoke(async (streamCreator) => {
    destination = streamCreator.writeHeaders({
      statusCode: 200,
      cookies: [],
      headers: {},
    });
    producer.pipe(destination);
    await finished(destination);
    return emptyResult;
  });

  if (!destination) {
    throw new Error("Wrapper did not start streaming");
  }

  return { destination, handlerPromise, response };
}

describe("cloudflare-node wrapper streaming", () => {
  it("holds the write callback until the response body is read", async () => {
    let destination: Writable | undefined;
    const { response } = await invoke(async (streamCreator) => {
      destination = streamCreator.writeHeaders({
        statusCode: 200,
        cookies: [],
        headers: {},
      });
      await finished(destination);
      return emptyResult;
    });
    const writable = destination!;
    const written: number[] = [];

    // The queue of the response body holds one chunk: the first write fills it.
    expect(writable.write(Buffer.from([0]), () => written.push(0))).toBe(false);
    await turns(10);
    expect(written).toEqual([]);

    // Reading the chunk makes room in the queue, which releases the callback.
    const reader = response.body!.getReader();
    expect((await reader.read()).value?.[0]).toBe(0);
    await waitFor(() => written.length === 1);

    // A chunk written while a read is pending is delivered right away.
    const pendingRead = reader.read();
    writable.write(Buffer.from([1]), () => written.push(1));
    expect((await pendingRead).value?.[0]).toBe(1);
    await waitFor(() => written.length === 2);

    writable.end();
    expect((await reader.read()).done).toBe(true);
  });

  it("bounds production and delivers chunks in order to a slow consumer", async () => {
    const source = createProducer(32);
    const { handlerPromise, response } = await startResponse(source.producer);

    await waitFor(() => source.produced > 0);
    await nextTurn();
    const producedWhileIdle = source.produced;
    await turns(25);

    expect(source.produced).toBe(producedWhileIdle);
    expect(source.produced).toBeLessThan(32);

    const reader = response.body!.getReader();
    const received: number[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      received.push(value[0]);
      expect(source.produced).toBeLessThanOrEqual(received.length + 3);
      await nextTurn();
    }

    await expect(handlerPromise).resolves.toBe(emptyResult);
    expect(received).toEqual(Array.from({ length: 32 }, (_, index) => index));
  });

  // Next.js writes the body to an `OpenNextNodeResponse` which is piped into the wrapper.
  it("does not read a large body ahead of the client through OpenNextNodeResponse", async () => {
    const chunkSize = 64 * 1024;
    const chunks = 128; // 8 MiB
    const source = createProducer(chunks, chunkSize);
    const { handlerPromise, response } = await invoke(async (streamCreator) => {
      const res = new OpenNextNodeResponse(
        () => {},
        async () => {},
        streamCreator,
      );
      res.statusCode = 200;
      res.flushHeaders();
      source.producer.pipe(res);
      await finished(res);
      return emptyResult;
    });

    // The client has not read anything yet.
    await waitFor(() => source.produced > 0);
    await turns(50);
    const producedWhileIdle = source.produced;
    await turns(50);
    expect(source.produced).toBe(producedWhileIdle);
    // Only the chunks buffered by the streams in between are read ahead.
    expect(source.produced * chunkSize).toBeLessThan(1024 * 1024);

    const body = new Uint8Array(await response.arrayBuffer());
    expect(body.byteLength).toBe(chunks * chunkSize);
    for (let i = 0; i < chunks; i++) {
      expect(body[i * chunkSize]).toBe(i);
    }
    await expect(handlerPromise).resolves.toBe(emptyResult);
  });

  it("cancels the bridge and its producer while settling the handler", async () => {
    const source = createProducer(1000);
    const { destination, handlerPromise, response } = await startResponse(
      source.producer,
    );
    const reader = response.body!.getReader();

    await reader.read();
    const cancellation = new Error("consumer cancelled");
    await reader.cancel(cancellation);

    await expect(handlerPromise).rejects.toMatchObject({
      code: "ERR_STREAM_PREMATURE_CLOSE",
    });
    expect(destination.destroyed).toBe(true);
    expect(source.producer.destroyed).toBe(true);
    expect(source.destroyedWith).toBeNull();
  });

  it("destroys the producer and errors the Web response when destroyed", async () => {
    const source = createProducer(1000);
    const { destination, handlerPromise, response } = await startResponse(
      source.producer,
    );
    const destruction = new Error("bridge destroyed");

    destination.destroy(destruction);

    await expect(handlerPromise).rejects.toThrow("bridge destroyed");
    await expect(response.text()).rejects.toThrow("bridge destroyed");
    expect(source.producer.destroyed).toBe(true);
    expect(source.destroyedWith).toBeNull();
  });

  it("returns a response without a body for a null body status", async () => {
    const { response, handlerPromise } = await invoke(async (streamCreator) => {
      const destination = streamCreator.writeHeaders({
        statusCode: 304,
        cookies: [],
        headers: {},
      });
      destination.end("ignored");
      await finished(destination);
      return emptyResult;
    });

    expect(response.status).toBe(304);
    expect(response.body).toBeNull();
    await expect(handlerPromise).resolves.toBe(emptyResult);
  });
});
