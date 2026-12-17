import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.fn();

vi.mock("node:fs", () => ({
  default: {
    readFileSync: vi.fn(() =>
      JSON.stringify({
        preview: {
          previewModeId: "preview-id",
          previewModeSigningKey: "signing-key",
          previewModeEncryptionKey: "encryption-key",
        },
      }),
    ),
  },
}));

vi.mock("node:https", () => ({
  default: {
    request: (...args: unknown[]) => requestMock(...args),
  },
}));

vi.mock("@opennextjs/aws/core/createGenericHandler.js", () => ({
  createGenericHandler: vi.fn(async ({ handler }) => handler),
}));

vi.mock("@opennextjs/aws/adapters/logger.js", () => ({
  debug: vi.fn(),
  error: vi.fn(),
}));

const { handler, isRevalidationSuccess } = await import(
  "@opennextjs/aws/adapters/revalidate.js"
);
const { debug } = await import("@opennextjs/aws/adapters/logger.js");

function mockHttpsResponse(
  statusCode: number,
  headers: Record<string, string>,
) {
  requestMock.mockImplementationOnce(
    (
      _url: string,
      _options: unknown,
      callback: (res: {
        statusCode: number;
        headers: Record<string, string>;
      }) => void,
    ) => {
      const req = Object.assign(new EventEmitter(), {
        end: () => callback({ statusCode, headers }),
      });
      return req;
    },
  );
}

describe("revalidate adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("isRevalidationSuccess", () => {
    it.each([
      {
        name: "200 with x-nextjs-cache: REVALIDATED",
        statusCode: 200,
        headers: { "x-nextjs-cache": "REVALIDATED" },
      },
      {
        name: "307 redirect with x-nextjs-cache: REVALIDATED",
        statusCode: 307,
        headers: { "x-nextjs-cache": "REVALIDATED" },
      },
      {
        name: "404 with x-nextjs-cache: REVALIDATED",
        statusCode: 404,
        headers: { "x-nextjs-cache": "REVALIDATED" },
      },
    ])("accepts $name", ({ statusCode, headers }) => {
      expect(isRevalidationSuccess(statusCode, headers)).toBe(true);
      expect(debug).not.toHaveBeenCalled();
    });

    it.each([200, 307, 404])(
      "accepts a %i PPR response with x-nextjs-postponed: 1, x-opennext-revalidated: 1 and no x-nextjs-cache",
      (statusCode) => {
        expect(
          isRevalidationSuccess(statusCode, {
            "x-nextjs-postponed": "1",
            "x-opennext-revalidated": "1",
          }),
        ).toBe(true);
        expect(debug).not.toHaveBeenCalled();
      },
    );

    describe("fallback shell revalidation", () => {
      const url = "/x/a?_opennext_fallback=1";

      it.each([200, 307, 404])(
        "accepts a %i response with x-opennext-fallback-revalidated: 1",
        (statusCode) => {
          expect(
            isRevalidationSuccess(
              statusCode,
              {
                "x-nextjs-cache": "REVALIDATED",
                "x-opennext-fallback-revalidated": "1",
                "x-opennext-revalidated": "1",
              },
              url,
            ),
          ).toBe(true);
        },
      );

      it.each([
        // An older server revalidates the requested path instead of the shell
        {
          name: "a revalidated path",
          headers: { "x-nextjs-cache": "REVALIDATED" },
        },
        {
          name: "a revalidated postponed path",
          headers: {
            "x-nextjs-postponed": "1",
            "x-opennext-revalidated": "1",
          },
        },
        // The shell was not stored
        { name: "no header", headers: { "x-nextjs-postponed": "1" } },
      ])("rejects $name", ({ headers }) => {
        expect(isRevalidationSuccess(200, headers, url)).toBe(false);
      });

      it("rejects a 500 response", () => {
        expect(
          isRevalidationSuccess(
            500,
            { "x-opennext-fallback-revalidated": "1" },
            url,
          ),
        ).toBe(false);
      });

      it("does not apply to other params", () => {
        expect(
          isRevalidationSuccess(
            200,
            { "x-nextjs-cache": "REVALIDATED" },
            "/x/a?_opennext_fallback=0&q=1",
          ),
        ).toBe(true);
      });
    });

    // e.g. a wrong preview mode id (blue/green deploy, message replayed against a new build):
    // Next.js serves the cached page, with the same headers as a regeneration.
    it.each([200, 307, 404])(
      "rejects a %i PPR response without x-opennext-revalidated, logged at the debug level",
      (statusCode) => {
        expect(
          isRevalidationSuccess(statusCode, { "x-nextjs-postponed": "1" }),
        ).toBe(false);
        expect(debug).toHaveBeenCalledTimes(1);
      },
    );

    it.each([
      {
        name: "500 with x-nextjs-cache: REVALIDATED",
        statusCode: 500,
        headers: { "x-nextjs-cache": "REVALIDATED" },
      },
      {
        name: "500 with x-nextjs-postponed: 1 and x-opennext-revalidated: 1",
        statusCode: 500,
        headers: { "x-nextjs-postponed": "1", "x-opennext-revalidated": "1" },
      },
      {
        name: "200 with x-nextjs-cache: HIT and x-opennext-revalidated: 1",
        statusCode: 200,
        headers: { "x-nextjs-cache": "HIT", "x-opennext-revalidated": "1" },
      },
      {
        name: "200 with x-nextjs-cache: HIT",
        statusCode: 200,
        headers: { "x-nextjs-cache": "HIT" },
      },
      {
        name: "200 with x-nextjs-cache: STALE and x-nextjs-postponed: 1",
        statusCode: 200,
        headers: {
          "x-nextjs-cache": "STALE",
          "x-nextjs-postponed": "1",
        },
      },
      {
        name: "200 with x-nextjs-postponed: 2 (segment prefetch)",
        statusCode: 200,
        headers: { "x-nextjs-postponed": "2" },
      },
      {
        name: "200 with no cache or postponed header",
        statusCode: 200,
        headers: {},
      },
      {
        name: "missing status code",
        statusCode: undefined,
        headers: { "x-nextjs-cache": "REVALIDATED" },
      },
    ])("rejects $name", ({ statusCode, headers }) => {
      expect(isRevalidationSuccess(statusCode, headers)).toBe(false);
    });
  });

  describe("handler", () => {
    it("succeeds for a revalidated PPR page without x-nextjs-cache", async () => {
      mockHttpsResponse(200, {
        "x-nextjs-postponed": "1",
        "x-opennext-revalidated": "1",
      });

      const result = await handler({
        type: "revalidate",
        records: [{ host: "example.com", url: "/ppr", id: "1" }],
      });

      expect(requestMock).toHaveBeenCalledWith(
        "https://example.com/ppr",
        {
          method: "HEAD",
          headers: {
            "x-prerender-revalidate": "preview-id",
            "x-isr": "1",
          },
        },
        expect.any(Function),
      );
      expect(result).toEqual({ type: "revalidate", records: [] });
    });

    it("returns failed records when the page was not revalidated or errors", async () => {
      mockHttpsResponse(200, { "x-nextjs-cache": "HIT" });
      mockHttpsResponse(200, { "x-nextjs-postponed": "1" });
      requestMock.mockImplementationOnce(() => {
        const req = Object.assign(new EventEmitter(), {
          end: () => req.emit("error", new Error("network error")),
        });
        return req;
      });

      const records = [
        { host: "example.com", url: "/hit", id: "1" },
        { host: "example.com", url: "/ppr-not-revalidated", id: "2" },
        { host: "example.com", url: "/err", id: "3" },
      ];
      const result = await handler({ type: "revalidate", records });

      expect(result).toEqual({ type: "revalidate", records });
    });

    it("retries a fallback shell revalidation handled as a path revalidation", async () => {
      // An older server ignores the param and revalidates the requested path
      mockHttpsResponse(200, {
        "x-nextjs-postponed": "1",
        "x-opennext-revalidated": "1",
      });
      const records = [
        {
          host: "example.com",
          url: "/x/a?_opennext_fallback=1",
          id: "1",
        },
      ];

      const result = await handler({ type: "revalidate", records });

      expect(requestMock).toHaveBeenCalledWith(
        "https://example.com/x/a?_opennext_fallback=1",
        expect.anything(),
        expect.any(Function),
      );
      expect(result).toEqual({ type: "revalidate", records });
    });
  });
});
