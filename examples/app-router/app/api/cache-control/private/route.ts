// `next.config` sets a cacheable `Cache-Control` on this path.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { user: "me" },
    {
      headers: {
        "Cache-Control":
          "private, no-cache, no-store, max-age=0, must-revalidate",
      },
    },
  );
}
