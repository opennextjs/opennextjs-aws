import { revalidateTag } from "next/cache";
import type { NextRequest } from "next/server";

// Marks the tag stale: the next request is served the stale entry while it regenerates.
export function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  revalidateTag(`prerendered-${id}`, "max");
  return new Response("DONE");
}
