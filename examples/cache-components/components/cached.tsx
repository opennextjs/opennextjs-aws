import { cacheLife, cacheTag } from "next/cache";

export async function FullyCachedComponent() {
  "use cache";
  return (
    <div>
      <p data-testid="fully-cached">{Date.now()}</p>
    </div>
  );
}

export async function FullyCachedComponentWithTag() {
  "use cache";
  cacheTag("fullyTagged");
  return (
    <div>
      <p data-testid="fully-cached-with-tag">{Date.now()}</p>
    </div>
  );
}

export async function ISRComponent() {
  "use cache";
  cacheLife({
    // A `stale` under 5 minutes would exclude the entry from the static shell.
    stale: 300,
    revalidate: 5,
  });
  return (
    <div>
      <p data-testid="isr">{Date.now()}</p>
    </div>
  );
}

export async function TaggedByIdComponent({ id }: { id: string }) {
  "use cache";
  cacheTag(`prerendered-${id}`);
  return (
    <div>
      <p data-testid="prerendered-value">{Date.now()}</p>
    </div>
  );
}
