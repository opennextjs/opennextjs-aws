import { setTimeout } from "node:timers/promises";

import type { Queue } from "types/overrides.js";
import {
  FALLBACK_SHELL_REVALIDATION_PARAM,
  ISR_HEADER,
  OPEN_NEXT_FALLBACK_REVALIDATED_HEADER,
  PRERENDER_REVALIDATE_HEADER,
} from "utils/cacheHeaders.js";

/**
 * Retries of a fallback shell revalidation that did not store the shell.
 *
 * The request can join a render of the same path already in flight in Next.js (i.e. the upgrade
 * scheduled with `partialPrefetching` by the request that queued it), which does not regenerate
 * the shell. The SQS queue retries it, this queue sends it immediately so it retries it here.
 */
const FALLBACK_SHELL_RETRIES = 3;
const FALLBACK_SHELL_RETRY_DELAY_MS = 1000;

const queue: Queue = {
  name: "dev-queue",
  send: async (message) => {
    const prerenderManifest = (await import("../../adapters/config/index.js"))
      .PrerenderManifest as any;
    const { host, url } = message.MessageBody;
    const protocol = host.includes("localhost") ? "http" : "https";
    const revalidateId: string = prerenderManifest.preview.previewModeId;
    const isFallbackShell = url.includes(
      `${FALLBACK_SHELL_REVALIDATION_PARAM}=1`,
    );
    for (let attempt = 0; ; attempt++) {
      const res = await globalThis.internalFetch(
        `${protocol}://${host}${url}`,
        {
          method: "HEAD",
          headers: {
            [PRERENDER_REVALIDATE_HEADER]: revalidateId,
            [ISR_HEADER]: "1",
          },
        },
      );
      if (
        !isFallbackShell ||
        res.headers.get(OPEN_NEXT_FALLBACK_REVALIDATED_HEADER) === "1" ||
        attempt >= FALLBACK_SHELL_RETRIES
      ) {
        return;
      }
      await setTimeout(FALLBACK_SHELL_RETRY_DELAY_MS);
    }
  },
};

export default queue;
