import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());

vi.mock("@aws-sdk/client-cloudfront", () => ({
  CloudFrontClient: vi.fn(() => ({ send })),
  CreateInvalidationCommand: vi.fn((input) => input),
}));

import cloudfront from "@opennextjs/aws/overrides/cdnInvalidation/cloudfront.js";

const page = (path: string) => ({
  initialPath: path,
  rawPath: path,
  resolvedRoutes: [{ route: path, type: "page" as const }],
});

describe("cloudfront cdn invalidation", () => {
  beforeEach(() => {
    send.mockReset();
    process.env.NEXT_BUILD_ID = "build-id";
    process.env.CLOUDFRONT_DISTRIBUTION_ID = "DIST";
  });

  it("invalidates the data URL of a Pages Router page", async () => {
    await cloudfront.invalidatePaths([page("/blog/post")]);

    expect(send.mock.calls[0][0].InvalidationBatch.Paths.Items).toEqual([
      "/blog/post",
      "/_next/data/build-id/blog/post.json*",
    ]);
  });

  it("invalidates the `index.json` data URL of the root page", async () => {
    await cloudfront.invalidatePaths([page("/")]);

    expect(send.mock.calls[0][0].InvalidationBatch.Paths.Items).toEqual([
      "/",
      "/_next/data/build-id/index.json*",
    ]);
  });
});
