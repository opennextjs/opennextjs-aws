import type {
  IncomingMessage,
  OutgoingHttpHeader,
  OutgoingHttpHeaders,
  ServerResponse,
} from "node:http";
import type { Socket } from "node:net";
import type { TransformCallback, Writable } from "node:stream";
import { Transform } from "node:stream";

import type { StreamCreator } from "types/open-next";
import { debug, error as logError } from "../adapters/logger";
import {
  CACHE_CONTROL_HEADER,
  NEXTJS_CACHE_HEADER,
  NO_STORE_CACHE_CONTROL,
  fixCacheControlForError,
  resolveCacheControl,
} from "../utils/cacheHeaders";
import { parseHeaders, parseSetCookieHeader } from "./util";

const SET_COOKIE_HEADER = "set-cookie";
const CANNOT_BE_USED = "This cannot be used in OpenNext";

// We only need to implement the methods that are used by next.js
export class OpenNextNodeResponse extends Transform implements ServerResponse {
  private _statusCode?: number;
  statusMessage = "";
  headers: OutgoingHttpHeaders = {};
  headersSent = false;
  _chunks: Buffer[] = [];
  headersAlreadyFixed = false;

  /**
   * Like on a native Node.js response, the status code is final once the headers have been sent.
   *
   * Next.js assigns `res.statusCode` again after `sendEtagResponse` ended a `304` response, which
   * would otherwise reset the status of the buffered response.
   */
  get statusCode(): number {
    return this._statusCode as number;
  }

  set statusCode(statusCode: number) {
    if (this.headersSent) {
      return;
    }
    this._statusCode = statusCode;
  }

  private _cookies: string[] = [];
  private responseStream?: Writable;
  private bodyLength = 0;

  // To comply with the ServerResponse interface :
  strictContentLength = false;
  assignSocket(_socket: Socket): void {
    throw new Error(CANNOT_BE_USED);
  }
  detachSocket(_socket: Socket): void {
    throw new Error(CANNOT_BE_USED);
  }
  // We might have to revisit those 3 in the future
  writeContinue(_callback?: (() => void) | undefined): void {
    throw new Error(CANNOT_BE_USED);
  }
  writeEarlyHints(
    _hints: Record<string, string | string[]>,
    _callback?: (() => void) | undefined,
  ): void {
    throw new Error(CANNOT_BE_USED);
  }
  writeProcessing(): void {
    throw new Error(CANNOT_BE_USED);
  }
  /**
   * This is a dummy request object to comply with the ServerResponse interface
   * It will never be defined
   */
  req!: IncomingMessage;
  chunkedEncoding = false;
  shouldKeepAlive = true;
  useChunkedEncodingByDefault = true;
  sendDate = false;
  connection: Socket | null = null;
  socket: Socket | null = null;
  setTimeout(_msecs: number, _callback?: (() => void) | undefined): this {
    throw new Error(CANNOT_BE_USED);
  }
  addTrailers(
    _headers: OutgoingHttpHeaders | readonly [string, string][],
  ): void {
    throw new Error(CANNOT_BE_USED);
  }

  constructor(
    private fixHeadersFn: (headers: OutgoingHttpHeaders) => void,
    private onEnd: (headers: OutgoingHttpHeaders) => Promise<void>,
    private streamCreator?: StreamCreator,
    private initialHeaders?: OutgoingHttpHeaders,
    statusCode?: number,
  ) {
    super();
    // We only set the status code if it is not a NaN and it is a number
    // Only allow status codes between 100 and 599 https://httpwg.org/specs/rfc9110.html#status.codes
    if (
      statusCode &&
      Number.isInteger(statusCode) &&
      statusCode >= 100 &&
      statusCode <= 599
    ) {
      this.statusCode = statusCode;
    }

    // https://github.com/vercel/next.js/blob/ea08bf2/packages/next/src/server/web/spec-extension/adapters/next-request.ts#L46-L54
    // We want to destroy this response when the original response/request is closed. (i.e when the client disconnects)
    // This is to support `request.signal.onabort` in route handlers
    streamCreator?.abortSignal?.addEventListener("abort", () => {
      this.destroy();
    });
  }

  // Necessary for next 12
  // We might have to implement all the methods here
  get originalResponse() {
    return this;
  }

  get finished() {
    return this.responseStream
      ? this.responseStream?.writableFinished
      : this.writableFinished;
  }

  /**
   * Sets a response header, replacing any existing value.
   *
   * `x-nextjs-cache` is the exception: the first value set is kept. It is the cache status of
   * the requested page, which a nested render on the same response must not replace (i.e. the
   * custom `/404` page with `getStaticProps` rendered for a cached `notFound` entry sets its own
   * status). OpenNext uses it to decide whether the requested page is revalidated.
   *
   * @param name Header name
   * @param value Header value or values
   * @return This response instance
   */
  setHeader(name: string, value: string | string[]): this {
    // The response destroyed with an error is final (see `_destroy`)
    if (this.errored) {
      return this;
    }
    const key = name.toLowerCase();
    if (key === NEXTJS_CACHE_HEADER && this.headers[key] !== undefined) {
      return this;
    }
    if (key === SET_COOKIE_HEADER) {
      if (Array.isArray(value)) {
        this._cookies = value;
      } else {
        this._cookies = [value];
      }
    }
    // Replace any existing header value (except `x-nextjs-cache` above)
    // See https://nodejs.org/docs/latest-v18.x/api/http.html#responsesetheadername-value
    this.headers[key] = value;

    return this;
  }

  removeHeader(name: string): this {
    if (this.errored) {
      return this;
    }
    const key = name.toLowerCase();
    if (key === SET_COOKIE_HEADER) {
      this._cookies = [];
    } else {
      delete this.headers[key];
    }
    return this;
  }

  hasHeader(name: string): boolean {
    const key = name.toLowerCase();
    if (key === SET_COOKIE_HEADER) {
      return this._cookies.length > 0;
    }
    return this.headers[key] !== undefined;
  }

  getHeaders(): OutgoingHttpHeaders {
    return this.headers;
  }

  getHeader(name: string): OutgoingHttpHeader | undefined {
    return this.headers[name.toLowerCase()];
  }

  getHeaderNames(): string[] {
    return Object.keys(this.headers);
  }

  /**
   * Sends the status code and the headers.
   *
   * The initial headers (middleware and `next.config`) replace the handler headers with the default
   * `"middleware"` priority (see `headersAndCookiesPriority`), and are replaced by them with `"handler"`.
   * Under middleware priority, Cache-Control also preserves explicit handler storage and validation
   * restrictions (see `resolveCacheControl`). A handler value equal to `NO_STORE_CACHE_CONTROL` is the
   * Next.js dynamic default and is still replaced, unless `keepsNoStoreCacheControl` is set on the
   * request context (draft mode request or API route).
   *
   * Only used directly in next@14+
   */
  flushHeaders() {
    this.headersSent = true;
    // Initial headers should be merged with the new headers
    // These initial headers are the one created either in the middleware or in next.config.js
    const store = globalThis.__openNextAls?.getStore();
    const mergeHeadersPriority = store?.mergeHeadersPriority ?? "middleware";
    if (this.initialHeaders) {
      const handlerCacheControl = this.headers[CACHE_CONTROL_HEADER];
      const initialCacheControl = this.initialHeaders[CACHE_CONTROL_HEADER];
      this.headers =
        mergeHeadersPriority === "middleware"
          ? {
              ...this.headers,
              ...this.initialHeaders,
            }
          : {
              ...this.initialHeaders,
              ...this.headers,
            };
      if (
        mergeHeadersPriority === "middleware" &&
        handlerCacheControl !== undefined &&
        initialCacheControl !== undefined &&
        (store?.keepsNoStoreCacheControl ||
          String(handlerCacheControl) !== NO_STORE_CACHE_CONTROL)
      ) {
        this.headers[CACHE_CONTROL_HEADER] = resolveCacheControl(
          handlerCacheControl,
          initialCacheControl,
        );
      }
      const initialCookies = parseSetCookieHeader(
        this.initialHeaders[SET_COOKIE_HEADER]?.toString(),
      );
      this._cookies =
        mergeHeadersPriority === "middleware"
          ? [...this._cookies, ...initialCookies]
          : [...initialCookies, ...this._cookies];
    }
    this.fixHeaders(this.headers);
    this.fixHeadersForError();

    // We need to fix the set-cookie header here
    this.headers[SET_COOKIE_HEADER] = this._cookies;

    const parsedHeaders = parseHeaders(this.headers);

    // We need to remove the set-cookie header from the parsed headers because
    // it does not handle multiple set-cookie headers properly
    delete parsedHeaders[SET_COOKIE_HEADER];

    if (this.streamCreator) {
      this.responseStream = this.streamCreator?.writeHeaders({
        statusCode: this.statusCode ?? 200,
        cookies: this._cookies,
        headers: parsedHeaders,
      });
      this.pipe(this.responseStream);
    }
  }

  appendHeader(name: string, value: string | string[]): this {
    const key = name.toLowerCase();
    if (!this.hasHeader(key)) {
      return this.setHeader(key, value);
    }
    const existingHeader = this.getHeader(key) as string | string[];
    const toAppend = Array.isArray(value) ? value : [value];
    const newValue = Array.isArray(existingHeader)
      ? [...existingHeader, ...toAppend]
      : [existingHeader, ...toAppend];
    return this.setHeader(key, newValue);
  }

  /**
   * Sets the status code and the given headers, then sends them.
   *
   * Every header goes through `setHeader` / `appendHeader`, so keys are lowercased, `Set-Cookie` is
   * kept with the other cookies and the first `x-nextjs-cache` value is kept.
   * Like Node.js, `headers` can be an object or a flat `[name, value, ...]` list. The given names
   * replace any existing value. As in Node.js when headers were set before, the last of the object
   * keys that differ only in case wins, a name repeated in a list gets all its values, and missing
   * or empty names are skipped.
   *
   * @param statusCode The status code
   * @param statusMessage The status message, or the headers when not a string
   * @param headers The headers
   * @return This response instance
   */
  writeHead(
    statusCode: number,
    statusMessage?: string | undefined,
    headers?: OutgoingHttpHeaders | OutgoingHttpHeader[] | undefined,
  ): this;
  writeHead(
    statusCode: number,
    headers?: OutgoingHttpHeaders | OutgoingHttpHeader[] | undefined,
  ): this;
  writeHead(
    statusCode: unknown,
    statusMessage?: unknown,
    headers?: unknown,
  ): this {
    if (this.errored) {
      return this;
    }
    let _headers = headers as
      | OutgoingHttpHeaders
      | OutgoingHttpHeader[]
      | undefined;
    let _statusMessage: string | undefined;
    if (typeof statusMessage === "string") {
      _statusMessage = statusMessage;
    } else {
      _headers = statusMessage as
        | OutgoingHttpHeaders
        | OutgoingHttpHeader[]
        | undefined;
    }
    if (Array.isArray(_headers)) {
      const listed = new Set<string>();
      for (let i = 0; i < _headers.length; i += 2) {
        const name = _headers[i];
        const value = _headers[i + 1];
        if (!name || value === undefined) {
          continue;
        }
        const key = String(name).toLowerCase();
        const headerValue = Array.isArray(value) ? value : String(value);
        if (listed.has(key)) {
          this.appendHeader(key, headerValue);
        } else {
          listed.add(key);
          this.setHeader(key, headerValue);
        }
      }
    } else if (_headers) {
      for (const [name, value] of Object.entries(_headers)) {
        if (name && value !== undefined) {
          this.setHeader(name, Array.isArray(value) ? value : String(value));
        }
      }
    }

    this.statusCode = statusCode as number;
    this.flushHeaders();
    return this;
  }

  /**
   * OpenNext specific method
   */

  fixHeaders(headers: OutgoingHttpHeaders) {
    if (this.headersAlreadyFixed) {
      return;
    }
    this.fixHeadersFn(headers);
    this.headersAlreadyFixed = true;
  }

  getFixedHeaders(): OutgoingHttpHeaders {
    // Do we want to apply this on writeHead?
    this.fixHeaders(this.headers);
    this.fixHeadersForError();
    // This way we ensure that the cookies are correct
    this.headers[SET_COOKIE_HEADER] = this._cookies;
    return this.headers;
  }

  getBody() {
    return Buffer.concat(this._chunks);
  }

  private _internalWrite(chunk: any, encoding: BufferEncoding) {
    // When encoding === 'buffer', chunk is already a Buffer
    // and does not need to be converted again.
    // @ts-expect-error TS2367 'encoding' can be 'buffer', but it's not in the
    // official type definition
    const buffer = encoding === "buffer" ? chunk : Buffer.from(chunk, encoding);
    this.bodyLength += buffer.length;
    if (this.streamCreator?.retainChunks !== false) {
      // Avoid keeping chunks around when the `StreamCreator` supports it to save memory
      this._chunks.push(buffer);
    }
    // No need to pass the encoding for buffers
    this.push(buffer);
    this.streamCreator?.onWrite?.();
  }

  _transform(
    chunk: any,
    encoding: BufferEncoding,
    callback: TransformCallback,
  ): void {
    if (!this.headersSent) {
      this.flushHeaders();
    }

    this._internalWrite(chunk, encoding);
    callback();
  }

  _flush(callback: TransformCallback): void {
    if (!this.headersSent) {
      this.flushHeaders();
    }
    // In some cases we might not have a store i.e. for example in the image optimization function
    // We may want to reconsider this in the future, it might be interesting to have access to this store everywhere
    globalThis.__openNextAls
      ?.getStore()
      ?.pendingPromiseRunner.add(this.onEnd(this.headers));
    this.streamCreator?.onFinish?.(this.bodyLength);

    //This is only here because of aws broken streaming implementation.
    //Hopefully one day they will be able to give us a working streaming implementation in lambda for everyone
    //If you're lucky you have a working streaming implementation in your aws account and don't need this
    //If not you can set the OPEN_NEXT_FORCE_NON_EMPTY_RESPONSE env variable to true
    //BE CAREFUL: Aws keeps rolling out broken streaming implementations even on accounts that had working ones before
    //This is not dependent on the node runtime used
    if (
      this.bodyLength === 0 &&
      // We use an env variable here because not all aws account have the same behavior
      // On some aws accounts the response will hang if the body is empty
      // We are modifying the response body here, this is not a good practice
      process.env.OPEN_NEXT_FORCE_NON_EMPTY_RESPONSE === "true"
    ) {
      debug('Force writing "SOMETHING" to the response body');
      this.push("SOMETHING");
    }
    callback();
  }

  /**
   * Sends an empty 500 when destroyed with an error before the headers are sent.
   *
   * Next.js destroys the response when the body stream errors before its first chunk.
   * The headers and cookies set so far are dropped as they belong to a response that was never sent.
   *
   * The error is handled by the 500, it is not emitted: an unhandled "error" event is an uncaught
   * exception which makes AWS Lambda exit before the response is sent.
   *
   * @param error The error passed to `destroy()`, if any
   * @param callback Called once the stream is destroyed
   */
  _destroy(error: Error | null, callback: (error?: Error | null) => void) {
    if (this.headersSent || !error) {
      super._destroy(error, callback);
      return;
    }
    this.statusCode = 500;
    this.headers = {};
    this._cookies = [];
    this.initialHeaders = undefined;
    try {
      this.flushHeaders();
      // See `_flush`
      this.responseStream?.end(
        process.env.OPEN_NEXT_FORCE_NON_EMPTY_RESPONSE === "true"
          ? "SOMETHING"
          : undefined,
      );
    } catch (e) {
      logError("Failed to send the response", e);
    }
    super._destroy(null, callback);
  }

  /**
   * New method in Node 18.15+
   * There are probably not used right now in Next.js, but better be safe than sorry
   */

  setHeaders(
    headers: Headers | Map<string, number | string | readonly string[]>,
  ): this {
    headers.forEach((value, key) => {
      this.setHeader(key, Array.isArray(value) ? value : value.toString());
    });
    return this;
  }

  /**
   * Next specific methods
   * On earlier versions of next.js, those methods are mandatory to make everything work
   */

  get sent() {
    return this.finished || this.headersSent;
  }

  getHeaderValues(name: string): string[] | undefined {
    const values = this.getHeader(name);

    if (values === undefined) return undefined;

    return (Array.isArray(values) ? values : [values]).map((value) =>
      value.toString(),
    );
  }

  send() {
    for (const chunk of this._chunks) {
      this.write(chunk);
    }
    this.end();
  }

  body(value: string) {
    this.write(value);
    return this;
  }

  onClose(callback: () => void) {
    this.on("close", callback);
  }

  redirect(destination: string, statusCode: number) {
    this.setHeader("Location", destination);
    this.statusCode = statusCode;

    // Since IE11 doesn't support the 308 header add backwards
    // compatibility using refresh header
    if (statusCode === 308) {
      this.setHeader("Refresh", `0;url=${destination}`);
    }

    //TODO: test to see if we need to call end here
    return this;
  }

  // For some reason, next returns the 500 error page with some cache-control headers
  // We need to fix that
  private fixHeadersForError() {
    // NOTE: this assigns to `this.headers` directly rather than going through
    // `this.setHeader()`, because for some reason `setHeader` is not even called from here.
    fixCacheControlForError(this.headers, this.statusCode);
  }
}
