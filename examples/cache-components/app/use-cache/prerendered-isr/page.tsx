import { ISRComponent } from "@/components/cached";
import { headers } from "next/headers";
import { Suspense } from "react";

// Prerendered at build time: the `use cache` value with a 5 seconds `revalidate` is part of the
// static shell and the request-dependent part is a postponed hole, so the entry goes stale by time.
async function RequestHeader() {
  const userAgent = (await headers()).get("user-agent");
  return (
    <p data-testid="prerendered-dynamic">
      Rendered for {userAgent ? "a client" : "nobody"}
    </p>
  );
}

export default function Page() {
  return (
    <main>
      <ISRComponent />
      <Suspense fallback={<p>Loading...</p>}>
        <RequestHeader />
      </Suspense>
    </main>
  );
}
