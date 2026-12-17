import fs from "node:fs";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import https from "node:https";
import path from "node:path";

import { createGenericHandler } from "../core/createGenericHandler.js";
import {
  FALLBACK_SHELL_REVALIDATION_PARAM,
  ISR_HEADER,
  NEXTJS_CACHE_HEADER,
  NEXT_POSTPONED_HEADER,
  OPEN_NEXT_FALLBACK_REVALIDATED_HEADER,
  OPEN_NEXT_REVALIDATED_HEADER,
  PRERENDER_REVALIDATE_HEADER,
} from "../utils/cacheHeaders.js";
import { debug, error } from "./logger.js";

const prerenderManifest = loadPrerenderManifest();

interface PrerenderManifest {
  preview: {
    previewModeId: string;
    previewModeSigningKey: string;
    previewModeEncryptionKey: string;
  };
}

export interface RevalidateEvent {
  type: "revalidate";
  records: {
    host: string;
    url: string;
    id: string;
  }[];
}

const ALLOWED_STATUS_CODES = [200, 307, 308, 404];

/**
 * Checks whether a HEAD revalidation response indicates that the page was revalidated.
 *
 * Next.js normally responds with `x-nextjs-cache: REVALIDATED`, except on pages with a
 * postponed (PPR) part where `x-nextjs-cache` is omitted and `x-nextjs-postponed: 1` is set
 * instead. That alone does not tell a regeneration from a cached hit, so a postponed response is
 * only a success when OpenNext also set `x-opennext-revalidated: 1`, i.e. when the server accepted
 * the preview mode id and Next.js handled the request as an on-demand revalidation.
 *
 * A fallback shell revalidation (a URL with `FALLBACK_SHELL_REVALIDATION_PARAM`) is only a
 * success with `x-opennext-fallback-revalidated: 1`, set once the shell is stored. An older server
 * ignores the param and revalidates the requested path instead, so the message is retried.
 *
 * @param statusCode The HTTP status code of the response
 * @param headers The HTTP headers of the response
 * @param url The revalidated URL
 * @return Whether the revalidation succeeded
 */
export function isRevalidationSuccess(
  statusCode: number | undefined,
  headers: IncomingHttpHeaders,
  url = "",
): boolean {
  if (!ALLOWED_STATUS_CODES.includes(statusCode ?? 0)) {
    return false;
  }
  if (isFallbackShellRevalidationUrl(url)) {
    return headers[OPEN_NEXT_FALLBACK_REVALIDATED_HEADER] === "1";
  }
  const isPostponed =
    headers[NEXTJS_CACHE_HEADER] === undefined &&
    headers[NEXT_POSTPONED_HEADER] === "1";
  const isRevalidated = headers[OPEN_NEXT_REVALIDATED_HEADER] === "1";
  if (isPostponed && !isRevalidated) {
    debug(
      `Postponed response without \`${OPEN_NEXT_REVALIDATED_HEADER}\`, the page was not revalidated`,
    );
  }
  return (
    headers[NEXTJS_CACHE_HEADER] === "REVALIDATED" ||
    (isPostponed && isRevalidated)
  );
}

/**
 * Whether a queued URL is a fallback shell revalidation.
 *
 * @param url The queued URL, a path with an optional query
 * @returns `true` when the URL has `FALLBACK_SHELL_REVALIDATION_PARAM=1`
 */
function isFallbackShellRevalidationUrl(url: string) {
  const query = url.split("?")[1]?.split("#")[0];
  return (
    new URLSearchParams(query).get(FALLBACK_SHELL_REVALIDATION_PARAM) === "1"
  );
}

const defaultHandler = async (event: RevalidateEvent) => {
  const failedRecords: RevalidateEvent["records"] = [];
  for (const record of event.records) {
    const { host, url } = record;
    debug("Revalidating stale page", { host, url });

    // Make a HEAD request to the page to revalidate it. This will trigger
    // the page to be re-rendered and cached in S3
    // - HEAD request is used b/c it's not necessary to make a GET request
    //   and have CloudFront cache the request. This is because the request
    //   does not have real life headers and the cache won't be used anyway.
    // - "previewModeId" is used to ensure the page is revalidated in a
    //   blocking way in lambda
    //   https://github.com/vercel/next.js/blob/1088b3f682cbe411be2d1edc502f8a090e36dee4/packages/next/src/server/api-utils/node.ts#L353
    try {
      await new Promise<IncomingMessage>((resolve, reject) => {
        const req = https.request(
          `https://${host}${url}`,
          {
            method: "HEAD",
            headers: {
              [PRERENDER_REVALIDATE_HEADER]:
                prerenderManifest.preview.previewModeId,
              [ISR_HEADER]: "1",
            },
          },
          (res) => {
            debug("revalidating", {
              url,
              host,
              headers: res.headers,
              statusCode: res.statusCode,
            });
            if (!isRevalidationSuccess(res.statusCode, res.headers, url)) {
              failedRecords.push(record);
            }
            resolve(res);
          },
        );
        req.on("error", (err) => {
          error("Error revalidating page", { host, url });
          reject(err);
        });
        req.end();
      });
    } catch (err) {
      failedRecords.push(record);
    }
  }
  if (failedRecords.length > 0) {
    error(`Failed to revalidate ${failedRecords.length} pages`, {
      failedRecords,
    });
  }

  return {
    type: "revalidate",
    // Records returned here are the ones that failed to revalidate
    records: failedRecords,
  };
};

export const handler = await createGenericHandler({
  handler: defaultHandler,
  type: "revalidate",
});

function loadPrerenderManifest() {
  const filePath = path.join("prerender-manifest.json");
  const json = fs.readFileSync(filePath, "utf-8");
  return JSON.parse(json) as PrerenderManifest;
}
