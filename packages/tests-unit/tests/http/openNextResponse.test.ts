import { Writable } from "node:stream";

import { OpenNextNodeResponse } from "@opennextjs/aws/http/openNextResponse.js";
import type { StreamCreator } from "@opennextjs/aws/types/open-next.js";
import { afterEach, vi } from "vitest";

const NO_STORE = "private, no-cache, no-store, max-age=0, must-revalidate";

type Prelude = Parameters<StreamCreator["writeHeaders"]>[0];

/**
 * Creates a response with a `StreamCreator` recording what the wrapper receives.
 *
 * @param abortSignal The signal of the client request
 * @returns The response, the preludes passed to `writeHeaders` and the body written
 */
function setup(abortSignal?: AbortSignal) {
  const preludes: Prelude[] = [];
  const body = { text: "", ended: false };
  const streamCreator: StreamCreator = {
    writeHeaders: (prelude) => {
      preludes.push(prelude);
      return new Writable({
        write(chunk, _encoding, callback) {
          body.text += chunk;
          callback();
        },
        final(callback) {
          body.ended = true;
          callback();
        },
      });
    },
    abortSignal,
  };
  const res = new OpenNextNodeResponse(
    (headers) => {
      headers["x-opennext"] = "1";
    },
    async () => {},
    streamCreator,
    { "set-cookie": "mw=1", "x-middleware": "1" },
  );
  const closed = new Promise((resolve) => res.on("close", resolve));
  return { res, preludes, body, closed };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OpenNextNodeResponse destroy", () => {
  it("sends an empty non-cacheable 500 when destroyed with an error before the headers", async () => {
    const { res, preludes, body, closed } = setup();
    const onError = vi.fn();
    res.on("error", onError);
    res.setHeader("content-length", "1234");
    res.setHeader("cache-control", "s-maxage=31536000");
    res.setHeader("set-cookie", ["session=secret"]);

    const error = new Error("boom");
    res.destroy(error);
    // Like Next.js rendering an error page in the destroyed response
    res.statusCode = 500;
    res.writeHead(404, { "x-late": "1" });
    res.setHeader("set-cookie", ["late=1"]);
    res.end("error page");
    await closed;

    expect(preludes).toEqual([
      {
        statusCode: 500,
        cookies: [],
        headers: { "cache-control": NO_STORE, "x-opennext": "1" },
      },
    ]);
    expect(body).toEqual({ text: "", ended: true });
    // An unhandled "error" event would be an uncaught exception
    expect(onError).not.toHaveBeenCalled();
    expect(res.errored).toBe(error);
  });

  it("writes a body when OPEN_NEXT_FORCE_NON_EMPTY_RESPONSE is set", async () => {
    vi.stubEnv("OPEN_NEXT_FORCE_NON_EMPTY_RESPONSE", "true");
    const { res, body, closed } = setup();

    res.destroy(new Error("boom"));
    await closed;

    expect(body).toEqual({ text: "SOMETHING", ended: true });
  });

  it("honors OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS", async () => {
    vi.stubEnv("OPEN_NEXT_DANGEROUSLY_SET_ERROR_HEADERS", "true");
    const { res, preludes, closed } = setup();

    res.destroy(new Error("boom"));
    await closed;

    expect(preludes[0].headers).toEqual({ "x-opennext": "1" });
  });

  it("does not respond when destroyed without an error", async () => {
    const { res, preludes, closed } = setup();

    res.destroy();
    await closed;

    expect(preludes).toEqual([]);
  });

  it("does not respond when the client has disconnected", async () => {
    const controller = new AbortController();
    const { preludes, closed } = setup(controller.signal);

    controller.abort();
    await closed;

    expect(preludes).toEqual([]);
  });

  it("does not change a response whose headers were sent", async () => {
    const { res, preludes, body, closed } = setup();
    const error = new Error("boom");
    const onError = vi.fn();
    res.on("error", onError);

    res.write("partial");
    res.destroy(error);
    await closed;

    expect(preludes).toHaveLength(1);
    expect(preludes[0].statusCode).toBe(200);
    expect(body.text).toBe("partial");
    expect(onError).toHaveBeenCalledWith(error);
  });

  it("is a no-op after a normal response", async () => {
    const { res, preludes, body, closed } = setup();

    res.end("hello");
    // `autoDestroy` destroys the stream
    await closed;

    expect(preludes).toHaveLength(1);
    expect(preludes[0].statusCode).toBe(200);
    expect(body).toEqual({ text: "hello", ended: true });
  });

  it("still destroys the stream when the wrapper throws", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const res = new OpenNextNodeResponse(
      () => {},
      async () => {},
      {
        writeHeaders: () => {
          throw new Error("closed");
        },
      },
    );
    const closed = new Promise((resolve) => res.on("close", resolve));

    // No "error" event, which would be unhandled
    res.destroy(new Error("boom"));
    await closed;

    expect(consoleError).toHaveBeenCalledWith(
      "Failed to send the response",
      expect.objectContaining({ message: "closed" }),
    );
    consoleError.mockRestore();
  });
});

describe("OpenNextNodeResponse setHeader", () => {
  // The second value simulates a custom `/404` page with `getStaticProps`, rendered on the
  // same response for a cached `notFound` entry, setting its own cache status.
  it.each([
    ["STALE", "HIT"],
    ["HIT", "STALE"],
    ["MISS", "HIT"],
  ])("keeps the first x-nextjs-cache value (%s, then %s)", (first, second) => {
    const { res } = setup();

    res.setHeader("x-nextjs-cache", first);
    res.setHeader("X-Nextjs-Cache", second);

    expect(res.getHeader("x-nextjs-cache")).toBe(first);
  });

  it("still replaces the other headers", () => {
    const { res } = setup();

    res.setHeader("cache-control", "s-maxage=1");
    res.setHeader("cache-control", "s-maxage=2");

    expect(res.getHeader("cache-control")).toBe("s-maxage=2");
  });
});

describe("OpenNextNodeResponse writeHead", () => {
  it("keeps a Set-Cookie with the other cookies", () => {
    const { res, preludes } = setup();

    res.writeHead(200, { "Set-Cookie": "session=1" });

    expect(preludes[0].cookies).toEqual(["session=1", "mw=1"]);
  });

  it("replaces a previous value and keeps every value repeated in a flat list", () => {
    const { res, preludes } = setup();
    res.setHeader("set-cookie", "old=1");

    res.writeHead(200, ["Set-Cookie", "a=1", "Set-Cookie", "b=2"]);

    expect(preludes[0].cookies).toEqual(["a=1", "b=2", "mw=1"]);
  });

  it("keeps the last of the object keys that differ only in case", () => {
    const { res, preludes } = setup();

    res.writeHead(200, {
      "Cache-Control": "private, no-store",
      "cache-control": "public, s-maxage=60",
    });

    expect(preludes[0].headers["cache-control"]).toBe("public, s-maxage=60");
  });

  it("skips missing and empty names in a flat list", () => {
    const { res, preludes } = setup();

    res.writeHead(200, [
      "",
      "empty",
      undefined as unknown as string,
      "missing",
      "X-A",
      "1",
    ]);

    expect(preludes[0].headers["x-a"]).toBe("1");
    expect(Object.keys(preludes[0].headers)).not.toContain("");
    expect(Object.keys(preludes[0].headers)).not.toContain("undefined");
  });

  it("keeps the first x-nextjs-cache value", () => {
    const { res } = setup();
    res.setHeader("x-nextjs-cache", "STALE");

    res.writeHead(200, { "X-Nextjs-Cache": "HIT" });

    expect(res.getHeader("x-nextjs-cache")).toBe("STALE");
  });

  it("converts numbers and skips undefined values", () => {
    const { res, preludes } = setup();

    res.writeHead(200, "OK", {
      "Content-Length": 12,
      "X-Undefined": undefined,
    });

    expect(preludes[0].statusCode).toBe(200);
    expect(preludes[0].headers["content-length"]).toBe("12");
    expect(preludes[0].headers).not.toHaveProperty("x-undefined");
  });
});

describe("OpenNextNodeResponse initial headers", () => {
  const CONFIG_CACHE_CONTROL = "public, s-maxage=600";

  /**
   * Creates a response with initial (middleware / next.config) headers.
   *
   * @param context The request context, no `__openNextAls` store when undefined
   * @param initialHeaders The initial headers
   * @returns The response and the preludes passed to `writeHeaders`
   */
  function setupInitial(
    context?: {
      mergeHeadersPriority?: "middleware" | "handler";
      keepsNoStoreCacheControl?: boolean;
    },
    initialHeaders: Record<string, string> = {
      "cache-control": CONFIG_CACHE_CONTROL,
      "x-initial": "1",
      "set-cookie": "mw=1",
    },
  ) {
    if (context) {
      vi.stubGlobal("__openNextAls", {
        getStore: () => ({
          ...context,
          pendingPromiseRunner: { add: () => {} },
        }),
      });
    }
    const preludes: Prelude[] = [];
    const res = new OpenNextNodeResponse(
      () => {},
      async () => {},
      {
        writeHeaders: (prelude) => {
          preludes.push(prelude);
          return new Writable({ write: (_chunk, _encoding, cb) => cb() });
        },
      },
      initialHeaders,
    );
    return { res, preludes };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([undefined, { mergeHeadersPriority: "middleware" as const }])(
    "replace the handler headers by default (context: %o)",
    (context) => {
      const { res, preludes } = setupInitial(context);

      res.setHeader("cache-control", "public, max-age=60");
      res.setHeader("x-initial", "handler");
      res.setHeader("set-cookie", ["session=1"]);
      res.end();

      expect(preludes).toEqual([
        {
          statusCode: 200,
          cookies: ["session=1", "mw=1"],
          headers: { "cache-control": CONFIG_CACHE_CONTROL, "x-initial": "1" },
        },
      ]);
    },
  );

  it.each(["private, no-store", "no-store", "no-cache", "Private, max-age=0"])(
    "keep a handler Cache-Control that restricts storage or reuse (%s)",
    (value) => {
      const { res, preludes } = setupInitial();

      res.setHeader("Cache-Control", value);
      res.end();

      expect(preludes[0].headers).toEqual({
        "cache-control": value,
        "x-initial": "1",
      });
    },
  );

  it("replace the Next.js default Cache-Control outside of draft mode", () => {
    const { res, preludes } = setupInitial({ keepsNoStoreCacheControl: false });

    res.setHeader("Cache-Control", NO_STORE);
    res.end();

    expect(preludes[0].headers["cache-control"]).toBe(CONFIG_CACHE_CONTROL);
  });

  it("keep the draft mode Cache-Control", () => {
    const { res, preludes } = setupInitial({ keepsNoStoreCacheControl: true });

    res.setHeader("Cache-Control", NO_STORE);
    res.end();

    expect(preludes[0].headers["cache-control"]).toBe(NO_STORE);
  });

  it("replace the handler Cache-Control with a qualified private directive", () => {
    const { res, preludes } = setupInitial(undefined, {
      "cache-control": "private, no-store",
    });

    res.setHeader("Cache-Control", 'private="set-cookie", s-maxage=60');
    res.end();

    expect(preludes[0].headers["cache-control"]).toBe("private, no-store");
  });

  it("keep a private Cache-Control from the middleware over a weaker private handler one", () => {
    const { res, preludes } = setupInitial(undefined, {
      "cache-control": "private, no-store",
    });

    res.setHeader("Cache-Control", "private, max-age=300");
    res.end();

    expect(preludes[0].headers["cache-control"]).toBe("private, no-store");
  });

  it("keep a private Cache-Control from the middleware over a public handler one", () => {
    const { res, preludes } = setupInitial(undefined, {
      "cache-control": "private, no-store",
    });

    res.setHeader("Cache-Control", "public, s-maxage=60");
    res.end();

    expect(preludes[0].headers["cache-control"]).toBe("private, no-store");
  });

  it("keep the handler Cache-Control when there is no initial one", () => {
    const { res, preludes } = setupInitial(undefined, { "x-initial": "1" });

    res.setHeader("Cache-Control", "public, s-maxage=60");
    res.end();

    expect(preludes[0].headers["cache-control"]).toBe("public, s-maxage=60");
  });

  it("are replaced by the handler headers with the handler priority", () => {
    const { res, preludes } = setupInitial({ mergeHeadersPriority: "handler" });

    res.setHeader("Cache-Control", "public, max-age=60");
    res.setHeader("set-cookie", ["session=1"]);
    res.end();

    expect(preludes).toEqual([
      {
        statusCode: 200,
        cookies: ["mw=1", "session=1"],
        headers: { "cache-control": "public, max-age=60", "x-initial": "1" },
      },
    ]);
  });

  // Next.js sets the `next.config` and middleware headers on the response before rendering,
  // then appends the `RSC` variants to its `Vary` header.
  it.each([
    [undefined],
    [{ mergeHeadersPriority: "middleware" as const }],
    [{ mergeHeadersPriority: "handler" as const }],
  ])("append the handler Vary to the initial Vary (context: %o)", (context) => {
    const { res, preludes } = setupInitial(context, { vary: "Origin" });

    res.appendHeader("vary", "RSC, Next-Router-State-Tree");
    res.end();

    expect(preludes[0].headers.vary).toBe(
      "Origin, RSC, Next-Router-State-Tree",
    );
  });

  it("do not repeat a Vary value of the handler", () => {
    const { res, preludes } = setupInitial(undefined, {
      vary: "origin, Accept-Encoding",
    });

    res.setHeader("vary", "RSC, Origin");
    res.end();

    expect(preludes[0].headers.vary).toBe("origin, Accept-Encoding, RSC");
  });

  it.each([
    ["Origin", "*"],
    ["*", "RSC, Next-Router-State-Tree"],
  ])(
    "a Vary * wins over the other values (initial: %s, handler: %s)",
    (initial, handler) => {
      const { res, preludes } = setupInitial(undefined, { vary: initial });

      res.setHeader("vary", handler);
      res.end();

      expect(preludes[0].headers.vary).toBe("*");
    },
  );

  it.each([
    [undefined, CONFIG_CACHE_CONTROL],
    [{ mergeHeadersPriority: "handler" as const }, "public, max-age=60"],
  ])(
    "merge the mixed-case writeHead headers (context: %o)",
    (context, expected) => {
      const { res, preludes } = setupInitial(context);

      res.writeHead(200, { "Cache-Control": "public, max-age=60" });
      res.end();

      expect(preludes[0].headers).toEqual({
        "cache-control": expected,
        "x-initial": "1",
      });
    },
  );

  it("keep a private writeHead Cache-Control with the middleware priority", () => {
    const { res, preludes } = setupInitial();

    res.writeHead(200, ["Cache-Control", "private, no-store"]);
    res.end();

    expect(preludes[0].headers["cache-control"]).toBe("private, no-store");
  });
});
