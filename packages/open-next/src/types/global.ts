import type { AsyncLocalStorage } from "node:async_hooks";
import type { OutgoingHttpHeaders } from "node:http";

import type {
  AssetResolver,
  CDNInvalidationHandler,
  IncrementalCache,
  ProxyExternalRequest,
  Queue,
  TagCache,
} from "types/overrides";

import type { DetachedPromiseRunner } from "../utils/promise";
import type { RequestCache } from "../utils/requestCache";
import type { OpenNextConfig, WaitUntil } from "./open-next";

export interface RequestData {
  geo?: {
    city?: string;
    country?: string;
    region?: string;
    latitude?: string;
    longitude?: string;
  };
  headers: OutgoingHttpHeaders;
  ip?: string;
  method: string;
  nextConfig?: {
    basePath?: string;
    i18n?: any;
    trailingSlash?: boolean;
  };
  page?: {
    name?: string;
    params?: { [key: string]: string | string[] };
  };
  url: string;
  body?: ReadableStream<Uint8Array>;
  signal: AbortSignal;
}

interface Entry {
  default: (props: { page: string; request: RequestData }) => Promise<{
    response: Response;
    waitUntil: Promise<void>;
  }>;
}

interface Entries {
  [k: string]: Entry | Promise<Entry>;
}

export interface EdgeRoute {
  name: string;
  page: string;
  regex: string[];
}

interface OpenNextRequestContext {
  // Unique ID for the request.
  requestId: string;
  pendingPromiseRunner: DetachedPromiseRunner;
  isISRRevalidation?: boolean;
  mergeHeadersPriority?: "middleware" | "handler";
  /**
   * Whether a handler `cache-control` equal to `NO_STORE_CACHE_CONTROL` is kept over the middleware
   * and `next.config` one (see `OpenNextNodeResponse.flushHeaders`).
   *
   * Next.js sets that value as the default of dynamic pages, which those headers can replace. It is
   * kept for a draft or preview mode request (Next.js sets the same value in draft mode) and for an
   * API route or App Router route handler (Next.js never sets that default there).
   */
  keepsNoStoreCacheControl?: boolean;
  /**
   * Last modified time of the cache entry (used in main functions, only available for ISR/SSG).
   *
   * Sent to the revalidation queue in `MessageBody.lastModified` and used to compute
   * `MessageDeduplicationId`. Also used by `fixISRHeaders` to compute the remaining TTL of a hit.
   */
  lastModified?: number;
  /**
   * Whether Next.js served a stale cache entry of the requested path, stale by tag or by time.
   *
   * Set by `patchBackgroundRevalidation` from the `isStale` verdict of the Next.js response cache,
   * read by `revalidateIfRequired` to queue the revalidation.
   */
  isStale?: boolean;
  /**
   * The cache key of the fallback shell read by the request (i.e. `/x/[id]`).
   *
   * Set by the cache adapter, used to deduplicate the queued revalidation of the shell.
   */
  fallbackShellKey?: string;
  /**
   * Whether Next.js served a stale fallback shell, stale by tag or by time.
   *
   * Set by `patchBackgroundRevalidation`, read by `revalidateIfRequired` to queue the revalidation
   * of the shell.
   */
  isStaleFallbackShell?: boolean;
  /**
   * Whether the request is a queued revalidation of a fallback shell, see
   * `FALLBACK_SHELL_REVALIDATION_PARAM`.
   *
   * The cache adapter then reports a miss for every page lookup, so that Next.js prerenders the
   * shell, and only writes the shell.
   */
  isFallbackShellRevalidation?: boolean;
  /**
   * Whether the regenerated fallback shell was stored, during a fallback shell revalidation.
   */
  isFallbackShellStored?: boolean;
  waitUntil?: WaitUntil;
  /** We use this to deduplicate write of the tags*/
  writtenTags: Set<string>;
  /** Per-request in-memory cache. Overrides can use this to store data scoped to the current request. */
  requestCache: RequestCache;
  /**
   * Host of the request (`x-forwarded-host` or `host` header).
   *
   * Used by `res.revalidate()` to revalidate pages served by another split function.
   * Only available in main functions.
   */
  host?: string;
}

declare global {
  // Needed in the cache adapter
  /**
   * The cache adapter for incremental static regeneration.
   * Only available in main functions and in the external middleware when `enableCacheInterception` is `true`.
   * Defined in `createMainHandler` and in `adapters/middleware.ts`.
   */
  var incrementalCache: IncrementalCache;

  /**
   * The cache adapter for the tag cache.
   * Only available in main functions and in the external middleware when `enableCacheInterception` is `true`.
   * Defined in `createMainHandler` and in `adapters/middleware.ts`.
   */
  var tagCache: TagCache;

  /**
   * The queue that is used to handle ISR revalidation requests.
   * Only available in main functions and in the external middleware when `enableCacheInterception` is `true`.
   * Defined in `createMainHandler` and in `adapters/middleware.ts`.
   */
  var queue: Queue;

  /**
   * A boolean that indicates if the DynamoDB cache is disabled.
   * @deprecated This will be removed, use `globalThis.openNextConfig.dangerous?.disableTagCache` instead.
   * Defined in esbuild banner for the cache adapter.
   */
  var disableDynamoDBCache: boolean;

  /**
   * A boolean that indicates if the incremental cache is disabled.
   * @deprecated This will be removed, use `globalThis.openNextConfig.dangerous?.disableIncrementalCache` instead.
   * Defined in esbuild banner for the cache adapter.
   */
  var disableIncrementalCache: boolean;

  /**
   * A boolean that indicates if the runtime is Edge.
   * Only available in `edge` runtime functions (i.e. external middleware or function with edge runtime).
   * Defined in `adapters/edge-adapter.ts`.
   */
  var isEdgeRuntime: true;

  /**
   * A boolean that indicates if we are running in debug mode.
   * Available in all functions.
   * Defined in the esbuild banner.
   */
  var openNextDebug: boolean;

  /**
   * The fetch function that should be used to make requests during the execution of the function.
   * Used to bypass Next intercepting and caching the fetch calls. Only available in main functions.
   * Defined in `adapters/server-adapter.ts` and in `adapters/middleware.ts`.
   */
  var internalFetch: typeof fetch;

  /**
   * The Open Next configuration object.
   * Available in all functions.
   * Defined in `createMainHandler` and in the `createGenericHandler`.
   */
  var openNextConfig: Partial<OpenNextConfig>;

  /**
   * The name of the function that is currently being executed.
   * Only available in main functions.
   * Defined in `createMainHandler`.
   */
  var fnName: string | undefined;
  /**
   * The unique identifier of the server.
   * Only available in main functions.
   * Defined in `createMainHandler`.
   */
  var serverId: string;

  /**
   * The AsyncLocalStorage instance that is used to store the request context.
   * Only available in main, middleware and edge functions.
   * Defined in `requestHandler.ts`, `adapters/middleware.ts` and `adapters/edge-adapter.ts`.
   */
  var __openNextAls: AsyncLocalStorage<OpenNextRequestContext>;

  /**
   * The entries object that contains the functions that are available in the function.
   * Only available in edge runtime functions.
   * Defined in the esbuild edge plugin.
   */
  var _ENTRIES: Entries;

  /**
   * The routes object that contains the routes that are available in the function.
   * Only available in edge runtime functions.
   * Defined in the esbuild edge plugin.
   */
  var _ROUTES: EdgeRoute[];

  /**
   * A map that is used in the edge runtime.
   * Only available in edge runtime functions.
   */
  var __storage__: Map<unknown, unknown>;

  /**
   * AsyncContext available globally in the edge runtime.
   * Only available in edge runtime functions.
   */
  var AsyncContext: any;

  /**
   * AsyncLocalStorage available globally in the edge runtime.
   * Only available in edge runtime functions.
   * Defined in createEdgeBundle.
   */
  // biome-ignore lint/suspicious/noRedeclare: This is only needed in the edge runtime
  var AsyncLocalStorage: any;

  /**
   * The versions of Open Next and Next.js.
   * Available everywhere.
   * Defined in the esbuild banner.
   */
  var openNextVersion: string;
  var nextVersion: string;

  /**
   * The function that is used when resolving external rewrite requests.
   * Only available in main functions
   * Defined in `createMainHandler`.
   */
  var proxyExternalRequest: ProxyExternalRequest;

  /**
   * The function that will be called when the CDN needs invalidating (either from `revalidateTag` or from `res.revalidate`)
   * Available in main functions
   * Defined in `createMainHandler`
   */
  var cdnInvalidationHandler: CDNInvalidationHandler;

  /**
   * The function called to resolve assets.
   * Available in main functions
   * Defined in `createMainHandler` when the middleware is internal
   */
  var assetResolver: AssetResolver | undefined;

  /**
   * A function to preload the routes.
   * This needs to be defined on globalThis because it can be used by custom overrides.
   * Only available in main functions.
   */
  var __next_route_preloader: (
    stage: "waitUntil" | "start" | "warmerEvent" | "onDemand",
  ) => Promise<void>;

  /**
   * This is the relative package path of the monorepo. It will be an empty string "" in normal repos.
   * ex. `packages/web`
   */
  var monorepoPackagePath: string;
}
