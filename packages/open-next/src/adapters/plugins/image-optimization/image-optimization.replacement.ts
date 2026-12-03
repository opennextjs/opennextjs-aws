import type { IncomingMessage, ServerResponse } from "node:http";

import type { APIGatewayProxyEventHeaders } from "aws-lambda";
import type { NextConfig } from "next/dist/server/config-shared";
//#override imports
import * as nextImageOptimizer from "next/dist/server/image-optimizer";
//#endOverride
import type { NextUrlWithParsedQuery } from "next/dist/server/request-meta";

import { compareSemver } from "utils/semver.js";
import { debug } from "../../logger.js";

//#override optimizeImage
/**
 * Loosely typed `next/dist/server/image-optimizer` functions.
 *
 * Their signatures vary across Next.js versions and the code has to compile
 * with the types of any supported version.
 */
type ImageOptimizerModule = {
  fetchExternalImage: (...args: any[]) => Promise<any>;
  fetchInternalImage: (...args: any[]) => Promise<any>;
  imageOptimizer: (...args: any[]) => Promise<any>;
  /** Added in Next.js 16.5 */
  getImageOptimizerTransformOptions: (nextConfig: NextConfig) => unknown;
};

export async function optimizeImage(
  headers: APIGatewayProxyEventHeaders,
  imageParams: any,
  nextConfig: NextConfig,
  handleRequest: (
    newReq: IncomingMessage,
    newRes: ServerResponse,
    newParsedUrl?: NextUrlWithParsedQuery,
  ) => Promise<void>,
) {
  const {
    fetchExternalImage,
    fetchInternalImage,
    imageOptimizer,
    getImageOptimizerTransformOptions,
  } = nextImageOptimizer as unknown as ImageOptimizerModule;

  const { isAbsolute, href } = imageParams;

  // The default value for maximumResponseBody is 50MB in Next code
  // https://github.com/vercel/next.js/blob/0f38c522/packages/next/src/shared/lib/image-config.ts#L164
  const maximumResponseBody =
    nextConfig.images?.maximumResponseBody || 50_000_000;

  /**
   * fetchExternalImage signature varies across Next.js versions:
   *   <=v15.5.9:       fetchExternalImage(href)
   *   v15.5.10–v15.x:  fetchExternalImage(href, maximumResponseBody)
   *   v16.0.0–v16.1.4: fetchExternalImage(href, dangerouslyAllowLocalIP)
   *   v16.1.5+:        fetchExternalImage(href, dangerouslyAllowLocalIP, maximumResponseBody)
   *
   * https://github.com/vercel/next.js/blob/bfe2ab4/packages/next/src/server/image-optimizer.ts#L711
   */
  // Next 16 rejects upstream hosts resolving to private IPs unless the user
  // opts out with `images.dangerouslyAllowLocalIP` — forward their setting
  // instead of always disabling the opt-out.
  const dangerouslyAllowLocalIP = Boolean(
    nextConfig.images?.dangerouslyAllowLocalIP,
  );

  const callFetchExternalImage = () => {
    const version = globalThis.nextVersion;

    if (compareSemver(version, ">=", "16.1.5")) {
      return fetchExternalImage(
        href,
        dangerouslyAllowLocalIP,
        maximumResponseBody,
      );
    }

    if (compareSemver(version, ">=", "16")) {
      return fetchExternalImage(href, dangerouslyAllowLocalIP);
    }

    if (compareSemver(version, ">=", "15.5.10")) {
      return fetchExternalImage(href, maximumResponseBody);
    }

    // <=v15.5.9
    return fetchExternalImage(href);
  };

  /**
   * fetchInternalImage signature varies across Next.js versions:
   *   <=v15.5.15, v16.0.0–v16.2.4:     fetchInternalImage(href, req, res, handleRequest)
   *   v15.5.16–v15.x, v16.2.5–v16.4.x: fetchInternalImage(href, req, res, maximumResponseBody, handleRequest)
   *   v16.5.0+:                        fetchInternalImage(href, req, res, handleRequest, imagesConfig)
   */
  const callFetchInternalImage = () => {
    const version = globalThis.nextVersion;
    // Next.js only reads a few properties of the request (`headers`, `method`
    // or `socket` depending on the version) and none of the response.
    const req = { headers };
    const res = {};

    // v16.5.0+
    if (compareSemver(version, ">=", "16.5.0")) {
      return fetchInternalImage(
        href,
        req,
        res,
        handleRequest,
        nextConfig.images,
      );
    }

    const isV15WithNewArgs =
      compareSemver(version, ">=", "15.5.16") &&
      compareSemver(version, "<", "16");

    // v15.5.16–v15.x, v16.2.5–v16.4.x
    if (isV15WithNewArgs || compareSemver(version, ">=", "16.2.5")) {
      return fetchInternalImage(
        href,
        req,
        res,
        maximumResponseBody,
        handleRequest,
      );
    }

    // <=v15.5.15, v16.0.0–v16.2.4
    return fetchInternalImage(href, req, res, handleRequest);
  };

  const imageUpstream = isAbsolute
    ? await callFetchExternalImage()
    : await callFetchInternalImage();

  // Since Next.js 16.5, `imageOptimizer` expects the transform options derived
  // from the config instead of the config itself.
  // `experimental.imgOptSafeMode` is not supported: `nextConfig.experimental`
  // only holds the defaults so `sharp` is always used.
  const transformOptions = compareSemver(globalThis.nextVersion, ">=", "16.5.0")
    ? getImageOptimizerTransformOptions(nextConfig)
    : nextConfig;

  const result = await imageOptimizer(
    imageUpstream,
    imageParams,
    transformOptions,
    // Not in dev mode: `isDev` in older Next.js versions, `opts` in newer ones.
    false,
  );
  debug("optimized result", result);
  return result;
}
//#endOverride
