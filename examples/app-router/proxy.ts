import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export default async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname; //new URL(request.url).pathname;

  const host = request.headers.get("host");
  const protocol = host?.startsWith("localhost") ? "http" : "https";
  if (path === "/redirect") {
    const u = new URL("/redirect-destination", `${protocol}://${host}`);
    // Next folds the cookies set through `cookies()` into a single comma-joined
    // `set-cookie` header, they have to be split back.
    // For: middleware.cookies.test.ts
    const cookieStore = await cookies();
    cookieStore.set("test", "success");
    // `Expires` contains a comma, it must not be mistaken for a cookie separator.
    cookieStore.set("test2", "success2", {
      expires: new Date(Date.now() + 1000 * 60 * 60 * 24 * 365),
    });
    return NextResponse.redirect(u);
  }
  // `response.cookies` also copies the cookies in the internal `x-middleware-set-cookie` header
  // which must not be exposed to the client.
  // Note: `cookies()` must not be used here as Next would then override the `set-cookie` header.
  // For: middleware.cookies.test.ts
  if (path === "/redirect-http-only-cookie") {
    const u = new URL("/redirect-destination", `${protocol}://${host}`);
    const response = NextResponse.redirect(u);
    response.cookies.set("http-only", "secret", { httpOnly: true });
    return response;
  }
  if (path === "/api/middleware-http-only-cookie") {
    const response = NextResponse.json({ hello: "middleware" });
    response.cookies.set("http-only", "secret", { httpOnly: true });
    return response;
  }
  if (path === "/rewrite") {
    const u = new URL("/rewrite-destination", `${protocol}://${host}`);
    return NextResponse.rewrite(u);
  }
  if (path === "/api/middleware") {
    return new NextResponse(JSON.stringify({ hello: "middleware" }), {
      status: 200,
      headers: {
        "content-type": "application/json",
      },
    });
  }
  // An exact pathname check must not be bypassed with a trailing slash.
  // For: trailing.test.ts
  if (path === "/api/protected") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // A pathname check on a dynamic segment must apply whatever the encoding of the segment.
  // For: middleware.encoding.test.ts
  if (path === "/methods/get/dynamic-segments/protected") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (path === "/rewrite-external") {
    const u = new URL("https://opennext.js.org/share.png");
    return NextResponse.rewrite(u);
  }
  if (path === "/rewrite-status-code") {
    const u = new URL("/rewrite-destination", `${protocol}://${host}`);
    return NextResponse.rewrite(u, {
      status: 403,
    });
  }
  // For: middleware.next.test.ts
  if (path === "/next-status-code" || path === "/next-status-code-dynamic") {
    return NextResponse.next({ status: 404 });
  }
  // A redirect status with a `location` header redirects, even on `next()`.
  // For: middleware.next.test.ts
  if (path === "/next-redirect") {
    const u = new URL("/redirect-destination", `${protocol}://${host}`);
    return NextResponse.next({ status: 307, headers: { location: u.href } });
  }
  if (path === "/cookies") {
    const res = NextResponse.next();
    res.cookies.set("foo", "bar");
    return res;
  }
  const requestHeaders = new Headers(request.headers);
  // Setting the Request Headers, this should be available in RSC
  requestHeaders.set("request-header", "request-header");
  requestHeaders.set(
    "search-params",
    `mw/${request.nextUrl.searchParams.get("searchParams") || ""}`,
  );
  // Next reads the script nonce from the request's `content-security-policy` header.
  // For: headers.test.ts
  if (path === "/headers/nonce") {
    requestHeaders.set(
      "content-security-policy",
      `script-src 'nonce-${btoa(crypto.randomUUID())}' 'strict-dynamic'`,
    );
  }
  const responseHeaders = new Headers();
  // Response headers should show up in the client's response headers
  responseHeaders.set("response-header", "response-header");

  // For dangerous.middlewareHeadersOverrideNextConfigHeaders we need to verify that middleware headers override next.config.js headers.
  if (path === "/headers/override-from-middleware") {
    responseHeaders.set("e2e-headers", "middleware");
    return NextResponse.json({}, { headers: responseHeaders });
  }

  // Set the cache control header with custom swr
  // For: isr.test.ts
  if (path === "/isr" && !request.headers.get("x-prerender-revalidate")) {
    responseHeaders.set(
      "cache-control",
      "max-age=10, stale-while-revalidate=999",
    );
  }

  // It is so that cloudfront doesn't cache the response
  // For /albums: segmentPrefetch.test.ts sends the same URL with different
  // `next-router-segment-prefetch` headers and no `_rsc` cache buster.
  if (
    path.startsWith("/revalidate-tag") ||
    path.startsWith("/revalidate-path") ||
    path.startsWith("/api/after/ssg") ||
    path === "/albums"
  ) {
    responseHeaders.set(
      "cache-control",
      "private, no-cache, no-store, max-age=0, must-revalidate",
    );
  }

  const r = NextResponse.next({
    headers: responseHeaders,
    request: {
      headers: requestHeaders,
    },
  });

  // Set cookies in middleware
  // For: middleware.cookies.test.ts
  r.cookies.set("from", "middleware", {
    expires: new Date(Date.now() + 1000 * 60 * 60 * 24 * 365),
  });
  r.cookies.set("with", "love", {
    expires: new Date(Date.now() + 1000 * 60 * 60 * 24 * 365),
  });

  return r;
}

export const config = {
  matcher: ["/((?!_next|favicon.ico|match|static|fonts|api/auth|og).*)"],
};
