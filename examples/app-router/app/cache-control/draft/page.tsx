import { draftMode } from "next/headers";

// `next.config` sets a cacheable `Cache-Control` on this path.
export default async function Page() {
  const { isEnabled } = await draftMode();
  return <p data-testid="draft">{isEnabled ? "draft" : "published"}</p>;
}
