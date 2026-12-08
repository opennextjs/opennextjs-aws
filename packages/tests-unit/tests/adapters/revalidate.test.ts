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
      {
        name: "200 PPR page with x-nextjs-postponed: 1 and no x-nextjs-cache",
        statusCode: 200,
        headers: { "x-nextjs-postponed": "1" },
      },
    ])("accepts $name", ({ statusCode, headers }) => {
      expect(isRevalidationSuccess(statusCode, headers)).toBe(true);
    });

    it.each([
      {
        name: "500 with x-nextjs-cache: REVALIDATED",
        statusCode: 500,
        headers: { "x-nextjs-cache": "REVALIDATED" },
      },
      {
        name: "500 with x-nextjs-postponed: 1",
        statusCode: 500,
        headers: { "x-nextjs-postponed": "1" },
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
      mockHttpsResponse(200, { "x-nextjs-postponed": "1" });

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
      requestMock.mockImplementationOnce(() => {
        const req = Object.assign(new EventEmitter(), {
          end: () => req.emit("error", new Error("network error")),
        });
        return req;
      });

      const records = [
        { host: "example.com", url: "/hit", id: "1" },
        { host: "example.com", url: "/err", id: "2" },
      ];
      const result = await handler({ type: "revalidate", records });

      expect(result).toEqual({ type: "revalidate", records });
    });
  });
});
