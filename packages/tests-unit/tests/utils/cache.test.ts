import Cache from "@opennextjs/aws/adapters/cache.js";
import ComposableCache from "@opennextjs/aws/adapters/composable-cache.js";
import { writeTags } from "@opennextjs/aws/utils/cache.js";
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

describe("writeTags", () => {
  const tagCache = {
    name: "mock",
    mode: "nextMode" as "nextMode" | "original",
    getByTag: vi.fn(),
    writeTags: vi.fn(),
  };
  let store: { writtenTags: Set<string> } | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ now: 10_000 });
    vi.clearAllMocks();
    store = { writtenTags: new Set() };
    tagCache.mode = "nextMode";
    tagCache.getByTag.mockResolvedValue(["path"]);
    globalThis.tagCache = tagCache as any;
    globalThis.openNextConfig = { dangerous: {} };
    globalThis.nextVersion = "16.5.2";
    globalThis.cdnInvalidationHandler = {
      name: "mock",
      invalidatePaths: vi.fn(),
    };
    globalThis.__openNextAls = { getStore: vi.fn(() => store) } as any;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const writes = () => (tagCache.writeTags as Mock).mock.calls.flat();

  it("does not write anything outside of a request", async () => {
    store = undefined;
    await writeTags([{ tag: "tag", expire: 1 }]);
    expect(tagCache.writeTags).not.toHaveBeenCalled();
  });

  it("does not repeat the same write", async () => {
    await writeTags([
      { tag: "tag", expire: 1 },
      { tag: "tag", expire: 1 },
    ]);
    await writeTags([{ tag: "tag", expire: 1 }]);
    expect(writes()).toEqual([[{ tag: "tag", expire: 1 }]]);
  });

  it("writes a tag only once when every cache handler revalidates it", async () => {
    await Promise.all([
      ComposableCache.updateTags(["tag"]),
      new Cache().revalidateTag(["tag"]),
    ]);
    expect(writes()).toEqual([[{ tag: "tag", expire: 10_000 }]]);
  });

  it("writes a tag revalidated again later in the request", async () => {
    await new Cache().revalidateTag("tag");
    vi.advanceTimersByTime(2_000);
    await new Cache().revalidateTag("tag");
    expect(writes()).toEqual([
      [{ tag: "tag", expire: 10_000 }],
      [{ tag: "tag", expire: 12_000 }],
    ]);
  });

  it("expires a tag marked as stale earlier in the request", async () => {
    await new Cache().revalidateTag("tag", { expire: 100 });
    await new Cache().revalidateTag("tag");
    expect(writes()).toEqual([
      [{ tag: "tag", stale: 10_000, expire: 110_000 }],
      [{ tag: "tag", expire: 10_000 }],
    ]);
  });

  it("writes a tag expired again later in the request with `expireTags`", async () => {
    await ComposableCache.expireTags("tag");
    vi.advanceTimersByTime(2_000);
    await ComposableCache.expireTags("tag");
    expect(writes()).toEqual([
      [{ tag: "tag", expire: 10_000 }],
      [{ tag: "tag", expire: 12_000 }],
    ]);
  });

  it("writes a path revalidated again later in the request in original mode", async () => {
    tagCache.mode = "original";
    await new Cache().revalidateTag("tag");
    vi.advanceTimersByTime(2_000);
    await new Cache().revalidateTag("tag");
    expect(writes()).toEqual([
      [{ path: "path", tag: "tag", expire: 10_000 }],
      [{ path: "path", tag: "tag", expire: 12_000 }],
    ]);
  });

  it("revalidates a path whose tag was registered earlier in the request", async () => {
    tagCache.mode = "original";
    await writeTags([{ path: "path", tag: "tag", revalidatedAt: 1 }]);
    await new Cache().revalidateTag("tag");
    expect(writes()).toEqual([
      [{ path: "path", tag: "tag", revalidatedAt: 1 }],
      [{ path: "path", tag: "tag", expire: 10_000 }],
    ]);
  });
});
