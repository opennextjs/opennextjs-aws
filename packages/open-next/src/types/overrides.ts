import type { Readable } from "node:stream";

import type { Extension, Meta, StoredComposableCacheEntry } from "types/cache";

import type {
  BaseEventOrResult,
  BaseOverride,
  InternalEvent,
  InternalResult,
  Origin,
  ResolvedRoute,
  StreamCreator,
  WaitUntil,
} from "./open-next";

// Queue

export interface QueueMessage {
  MessageDeduplicationId: string;
  MessageBody: {
    host: string;
    url: string;
    lastModified: number;
    eTag: string;
  };
  MessageGroupId: string;
}

/**
 * Triggers the revalidation of stale routes.
 */
export interface Queue {
  /**
   * Sends the revalidation request of a stale route.
   *
   * When the route is rendered by the Next server, it is called once the response is sent (in
   * `waitUntil` when the wrapper provides one).
   * With cache interception, it is awaited before the `STALE` response is returned.
   *
   * The returned promise should resolve once the message is accepted (or handed to `waitUntil`),
   * not once the route is revalidated, so that the response is not delayed.
   *
   * @param message The route to revalidate.
   * @returns A promise that resolves once the message is accepted.
   * @throws When the message can not be sent. The error is logged, and with cache interception the
   *   request falls back to the Next server.
   */
  send(message: QueueMessage): Promise<void>;
  name: string;
}

/**
 * Resolves assets in the routing layer.
 */
export interface AssetResolver {
  name: string;

  /**
   * Called by the routing layer to check for a matching static asset.
   *
   * @param event
   * @returns an `InternalResult` when an asset is found a the path from the event, undefined otherwise.
   */
  maybeGetAssetResult?: (
    event: InternalEvent,
  ) => Promise<InternalResult | undefined> | undefined;
}

// Incremental cache

export type CachedFile =
  | {
      type: "redirect";
      props?: Object;
      meta?: Meta;
    }
  | {
      type: "page";
      /** Absent when the build did not collect an `.html` file for this entry. */
      html?: string;
      json: Object;
      meta?: Meta;
    }
  | {
      type: "app";
      /**
       * The prerendered HTML.
       *
       * Absent when the build did not collect an `.html` file for this entry. Note that
       * Next.js writes the `.html` unconditionally when it prerenders an app page, so this
       * is only expected to be absent for a malformed build output. A PPR route with an
       * empty static shell is *not* one of those cases: the file is written, empty.
       */
      html?: string;
      /**
       * The RSC payload.
       *
       * Both `<page>.rsc` and `<page>.prefetch.rsc` are stored here, see `createAssets`.
       *
       * Absent when the build emitted neither file, which depends on the Next.js version:
       * - `15.x`: only for fallback shells. A PPR route emits a `.prefetch.rsc` in place of
       *   its `.rsc`, so the field is set but holds the *prefetch* payload, which this type
       *   can not distinguish from a full one.
       * - `>= 16.2`: `.prefetch.rsc` no longer exists and a PPR route only emits a `.rsc`
       *   when it is fully static, so the field is absent for postponed PPR routes and for
       *   fallback shells, and holds a full payload otherwise.
       */
      rsc?: string;
      meta?: Meta;
      segmentData?: Record<string, string>;
    }
  | {
      type: "route";
      body: string;
      meta?: Meta;
    }
  | {
      /** A page whose `getStaticProps` returned `notFound: true`. */
      type: "notFound";
      /**
       * Never written: Next.js stores no value for these pages, so they have no tags.
       * Declared so that `meta` can be read on any entry.
       */
      meta?: Meta;
    };

// type taken from: https://github.com/vercel/next.js/blob/9a1cd356/packages/next/src/server/response-cache/types.ts#L26-L38
export type CachedFetchValue = {
  kind: "FETCH";
  data: {
    headers: { [k: string]: string };
    body: string;
    url: string;
    status?: number;
    // field used by older versions of Next.js (see: https://github.com/vercel/next.js/blob/fda1ecc/packages/next/src/server/response-cache/types.ts#L23)
    tags?: string[];
  };
  // tags are only present with file-system-cache
  // fetch cache stores tags outside of cache entry
  tags?: string[];
};

export type WithLastModified<T> = {
  lastModified?: number;
  value?: T;
  /**
   * If set to true, we will not check the tag cache for this entry.
   * `revalidateTag` and `revalidatePath` may not work as expected.
   */
  shouldBypassTagCache?: boolean;
  /**
   * Optional callback notified of the tag cache verdict for this entry.
   *
   * This API is experimental and may change in a minor or patch release.
   *
   * An `IncrementalCache` can set it on an entry returned by `get`. OpenNext calls it once the
   * tag verdict is known, even when tag checks are skipped. As it is attached to the entry, the verdict always
   * applies to this read, even when the same key is read several times concurrently.
   *
   * - It is called at most once per `get`. It may not be called, i.e. when checking the tag cache fails
   *   (the entry is then treated as a miss).
   * - It is called before the entry is used: OpenNext has neither modified the entry nor handed
   *   it to Next.js. The callback must not modify the entry either.
   *   Note that an `IncrementalCache` returning the same object to concurrent reads shares it
   *   with the other readers.
   * - An entry that is neither revalidated nor stale may still not be used, i.e. when it does
   *   not hold the data needed to serve the request.
   * - It is awaited on the request path: long running work should be deferred
   *   (i.e. with `waitUntil`).
   * - Errors thrown by the callback are logged and ignored, they do not change how the entry
   *   is used.
   *
   * @experimental
   * @param result The tag cache verdict for this entry
   * @returns A promise that resolves once the verdict has been handled
   */
  onTagCacheResult?: (result: TagCacheResult) => Promise<void>;
};

export type CacheEntryType = Extension;

export type CacheValue<CacheType extends CacheEntryType> =
  (CacheType extends "fetch"
    ? CachedFetchValue
    : CacheType extends "cache"
      ? CachedFile
      : StoredComposableCacheEntry) & {
    /**
     * This is available for page cache entry, but only at runtime.
     */
    revalidate?: number | false;
    /**
     * This is available for page cache entry, but only at runtime.
     * The cache interceptor does not use it.
     */
    expire?: number;
  };

export type IncrementalCache = {
  get<CacheType extends CacheEntryType = "cache">(
    key: string,
    cacheType?: CacheType,
  ): Promise<WithLastModified<CacheValue<CacheType>> | null>;
  set<CacheType extends CacheEntryType = "cache">(
    key: string,
    value: CacheValue<CacheType>,
    isFetch?: CacheType,
  ): Promise<void>;
  delete(key: string): Promise<void>;
  name: string;
};

/**
 * The tag cache verdict for an entry, see `WithLastModified.onTagCacheResult`.
 *
 * `hasBeenRevalidated` and `isStaleFromTag` are `false` when the tag cache is not checked
 * (i.e. `shouldBypassTagCache`, disabled tag cache, or entries that are not checked against it).
 *
 * This API is experimental and may change in a minor or patch release.
 *
 * @experimental
 */
export type TagCacheResult = {
  /** Whether the entry has been revalidated (on demand) and must not be used */
  hasBeenRevalidated: boolean;
  /** Whether a tag of the entry is stale: the entry can be used but must be revalidated */
  isStaleFromTag: boolean;
  /** Whether the `revalidate` time of the entry has elapsed, `undefined` when not known */
  isStaleFromTime?: boolean;
};

// Tag cache

type BaseTagCache = {
  name: string;
};

/**
 * On get :
We have to check for every tag (after reading the incremental cache) that they have not been revalidated.

In DynamoDB, this would require 1 GetItem per tag (including internal one), more realistically 1 BatchGetItem per get (In terms of pricing, it would be billed as multiple single GetItem)

On set :
We don't have to do anything here

On revalidateTag for each tag :
We have to update a single entry for this tag

Pros :
- No need to prepopulate DDB
- Very little write

Cons :
- Might be slower on read
- One page request (i.e. GET request) could require to check a lot of tags (And some of them multiple time when used with the fetch cache)
- Almost impossible to do automatic cdn revalidation by itself
*/

export type NextModeTagCacheWriteInput =
  | string
  | {
      tag: string;
      /**
       * Timestamp in milliseconds since epoch after which the tag should be considered stale.
       */
      stale?: number;
      /**
       * Timestamp in milliseconds since epoch after which the tag should be considered expired.
       */
      expire?: number;
    };

export type NextModeTagCache = BaseTagCache & {
  mode: "nextMode";
  // Necessary for the composable cache
  getLastRevalidated(tags: string[]): Promise<number>;
  hasBeenRevalidated(tags: string[], lastModified?: number): Promise<boolean>;
  writeTags(tags: NextModeTagCacheWriteInput[]): Promise<void>;
  // Optional method to get paths by tags
  // It is used to automatically invalidate paths in the CDN
  getPathsByTags?: (tags: string[]) => Promise<string[]>;
  /**
   * Optional method to check if any tag has become stale (but not yet expired).
   * There are three possible states for a cache entry:
   * - **Fresh**: no tag has been revalidated since `lastModified` → returns `false`.
   * - **Stale**: at least one tag was revalidated after `lastModified` but has not yet expired →
   *   returns `true`. The cache entry is still served but `revalidate` is set to `1` to trigger
   *   background revalidation.
   * - **Expired**: at least one tag has fully expired → handled by `hasBeenRevalidated` returning
   *   `true`. This method is only called when `hasBeenRevalidated` returned `false`.
   */
  isStale?(tags: string[], lastModified?: number): Promise<boolean>;
};

export interface OriginalTagCacheWriteInput {
  tag: string;
  path: string;
  revalidatedAt?: number;
  /**
   * Timestamp in milliseconds since epoch after which the tag/path combination should be considered stale.
   */
  stale?: number;
  /**
   * Timestamp in milliseconds since epoch after which the tag/path combination should be considered expired.
   */
  expire?: number;
}

/**
 * On get :
We just check for the cache key in the tag cache. If it has been revalidated we just return null, otherwise we continue

On set :
We have to write both the incremental cache and check the tag cache for non existing tag/key combination. For non existing tag/key combination, we have to add them

On revalidateTag for each tag :
We have to update every possible combination for the requested tag

Pros :
- Very fast on read
- Only one query per get (On DynamoDB it's a lot cheaper)
- Can allow for automatic cdn invalidation on revalidateTag

Cons :
- Lots of write on set and revalidateTag
- Needs to be prepopulated at build time to work properly
 */
export type OriginalTagCache = BaseTagCache & {
  mode?: "original";
  getByTag(tag: string): Promise<string[]>;
  getByPath(path: string): Promise<string[]>;
  getLastModified(path: string, lastModified?: number): Promise<number>;
  writeTags(tags: OriginalTagCacheWriteInput[]): Promise<void>;
  /**
   * Optional method to check if any tag entry for the given path has become stale (but not yet expired).
   * There are three possible states for a cache entry:
   * - **Fresh**: no tag/path combination has been revalidated since `lastModified` → returns `false`.
   * - **Stale**: at least one tag/path combination was revalidated after `lastModified` but has not
   *   yet expired → returns `true`. The cache entry is still served but `revalidate` is set to `1`
   *   to trigger background revalidation.
   * - **Expired**: at least one tag/path combination has fully expired → handled by `getLastModified`
   *   returning `-1`. This method is only called when the entry is not fully expired.
   */
  isStale?(path: string, lastModified?: number): Promise<boolean>;
};

export type TagCache = NextModeTagCache | OriginalTagCache;

export type WrapperHandler<
  E extends BaseEventOrResult = InternalEvent,
  R extends BaseEventOrResult = InternalResult,
> = (
  handler: OpenNextHandler<E, R>,
  converter: Converter<E, R>,
) => Promise<(...args: any[]) => any>;

export type Wrapper<
  E extends BaseEventOrResult = InternalEvent,
  R extends BaseEventOrResult = InternalResult,
> = BaseOverride & {
  wrapper: WrapperHandler<E, R>;
  supportStreaming: boolean;
  edgeRuntime?: boolean;
};

export type OpenNextHandlerOptions = {
  // Create a `Writeable` for streaming responses.
  streamCreator?: StreamCreator;
  // Extends the liftetime of the runtime after the response is returned.
  waitUntil?: WaitUntil;
};

export type OpenNextHandler<
  E extends BaseEventOrResult = InternalEvent,
  R extends BaseEventOrResult = InternalResult,
> = (event: E, options?: OpenNextHandlerOptions) => Promise<R>;

export type Converter<
  E extends BaseEventOrResult = InternalEvent,
  R extends BaseEventOrResult = InternalResult,
> = BaseOverride & {
  convertFrom: (event: any) => Promise<E>;
  convertTo: (result: R, originalRequest?: any) => Promise<any>;
};

export type Warmer = BaseOverride & {
  invoke: (warmerId: string) => Promise<void>;
};

export type ImageLoader = BaseOverride & {
  load: (url: string) => Promise<{
    body?: Readable;
    contentType?: string;
    cacheControl?: string;
  }>;
};

export type OriginResolver = BaseOverride & {
  resolve: (path: string) => Promise<Origin | false>;
};

export type ProxyExternalRequest = BaseOverride & {
  proxy: (event: InternalEvent) => Promise<InternalResult>;
};

/**
 * Describes a path whose CDN entries must be invalidated.
 *
 * Includes the path before and after routing as well as the routes that matched
 * while resolving the request.
 */
type CDNPath = {
  /** The original request pathname before route resolution. */
  initialPath: string;
  /** The effective request pathname after route resolution. */
  rawPath: string;
  /** The routes that matched while resolving the request. */
  resolvedRoutes: ResolvedRoute[];
};

/**
 * Invalidates CDN entries after on-demand revalidation.
 *
 * Implementations must support path invalidation and may additionally support
 * native cache-tag invalidation.
 */
export type CDNInvalidationHandler = BaseOverride & {
  /**
   * Invalidates CDN entries associated with resolved paths.
   *
   * @param paths Paths and routing metadata for the entries to invalidate.
   * @returns A promise that resolves when invalidation is complete.
   */
  invalidatePaths: (paths: CDNPath[]) => Promise<void>;
  /**
   * Invalidates CDN entries associated with cache tags.
   *
   * Called once per `revalidateTag` call, after the tag cache has been updated,
   * with the tags passed to Next.js as is: hard tags from `revalidateTag()` and
   * soft tags (prefixed with `_N_T_/`) from `revalidatePath()`. Tags are not
   * expanded, i.e. the hard tags of the paths matching a soft tag are not added.
   *
   * When provided, `invalidatePaths` is no longer called for tag revalidation.
   * It is still used for `res.revalidate()` in the Pages Router.
   * When omitted, OpenNext resolves the tags to paths and calls `invalidatePaths`.
   *
   * The CDN integration must associate cached entries with the same tags, both
   * hard and soft, for invalidation to have an effect. For response-based CDN
   * caches, the wrapper or converter must propagate the request's cache tags to
   * the provider's response metadata.
   *
   * @param tags Cache tags associated with the entries to invalidate.
   * @returns A promise that resolves when invalidation is complete.
   */
  invalidateTags?: (tags: string[]) => Promise<void>;
};
