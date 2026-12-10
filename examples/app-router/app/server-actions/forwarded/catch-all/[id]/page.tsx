// A sibling of the catch-all, `/server-actions/forwarded/catch-all/<id>` is routed to it.
// This page does not bundle `saveDocDraft`.
// For: serverActions.test.ts
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <h1>Doc {id}</h1>;
}
