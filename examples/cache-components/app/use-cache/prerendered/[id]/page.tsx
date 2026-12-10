import { TaggedByIdComponent } from "@/components/cached";
import { headers } from "next/headers";
import { Suspense } from "react";
import { updatePrerenderedTag } from "./actions";

// Prerendered at build time: the tagged `use cache` value is part of the static shell and
// the request-dependent part is a postponed hole, so a revalidation regenerates a PPR entry.
export function generateStaticParams() {
  return [
    { id: "route-handler" },
    { id: "server-action" },
    { id: "spoofed-isr" },
  ];
}

async function RequestHeader() {
  const userAgent = (await headers()).get("user-agent");
  return (
    <p data-testid="prerendered-dynamic">
      Rendered for {userAgent ? "a client" : "nobody"}
    </p>
  );
}

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <main>
      <TaggedByIdComponent id={id} />
      <Suspense fallback={<p>Loading...</p>}>
        <RequestHeader />
      </Suspense>
      <form action={updatePrerenderedTag}>
        <input type="hidden" name="id" value={id} />
        <button type="submit" data-testid="update-tag">
          Update tag
        </button>
      </form>
    </main>
  );
}
