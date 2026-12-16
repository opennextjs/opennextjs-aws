import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export function middleware(request: NextRequest) {
  if (request.headers.get("x-throw")) {
    throw new Error("Middleware error");
  }

  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/rewrite-client-path")) {
    const url = request.nextUrl.clone();
    url.pathname = pathname.replace(
      /^\/rewrite-client-path/,
      "/rewrite-code-path",
    );
    return NextResponse.rewrite(url);
  }

  // For: cache-control.test.ts (`trailingSlash` is enabled)
  if (pathname === "/cache-control-middleware/ssr/") {
    return NextResponse.next({
      headers: { "cache-control": "public, s-maxage=300" },
    });
  }
  if (pathname === "/cache-control-middleware/gate/") {
    return NextResponse.next({
      headers: { "cache-control": "private, no-store" },
    });
  }

  return NextResponse.next({
    headers: {
      "x-from-middleware": "true",
      "x-test-pathname": pathname,
      "x-middleware-locale": request.nextUrl.locale,
      // We need to disable caching in cloudfront to ensure we always hit the origin for this test
      "cache-control": "private, no-store",
    },
  });
}

export const config = {
  matcher: [
    "/",
    "/ssr",
    "/rewrite-client-path/:path*",
    "/revalidate/:path*",
    "/cache-control-middleware/:path*",
  ],
};
