import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { TaggedByIdComponent } from "@/components/cached";
import { Suspense } from "react";

const readRandomBytes = promisify(randomBytes);

// Untracked I/O: Next.js does not see it, so it is only dynamic because it settles after the
// static stage of the prerender. If it settled within that stage (as fast I/O can on some
// runtimes), its value would be baked into the static shell and served to every request.
async function UncachedToken() {
  const bytes = await readRandomBytes(16);
  return <p data-testid="uncached-token">{bytes.toString("hex")}</p>;
}

// Prerendered at build time, then regenerated at runtime after its tag is invalidated.
export default function Page() {
  return (
    <main>
      <TaggedByIdComponent id="uncached" />
      <Suspense fallback={<p>Loading uncached data...</p>}>
        <UncachedToken />
      </Suspense>
    </main>
  );
}
