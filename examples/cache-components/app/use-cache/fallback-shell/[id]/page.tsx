import { TaggedByIdComponent } from "@/components/cached";
import { Suspense } from "react";

// A path outside `generateStaticParams` is served from the fallback shell of the route,
// which includes the tagged `use cache` value as it does not depend on `params`.
export function generateStaticParams() {
  return [{ id: "prerendered" }];
}

async function Param({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <p data-testid="fallback-param">{id}</p>;
}

export default function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <main>
      <TaggedByIdComponent id="fallback-shell" />
      <Suspense fallback={<p>Loading...</p>}>
        <Param params={params} />
      </Suspense>
    </main>
  );
}
