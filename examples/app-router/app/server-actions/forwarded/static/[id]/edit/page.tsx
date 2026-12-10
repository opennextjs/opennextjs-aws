import Editor from "../../../editor";
import { saveStaticDraft } from "../../actions";

// Only the prerendered params are served: the action is forwarded to a path that is not prerendered.
// For: serverActions.test.ts
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: "1" }];
}

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <div>
      <h1>Edit static item {id}</h1>
      <Editor
        id={id}
        href={`/server-actions/forwarded/${id}`}
        save={saveStaticDraft}
      />
    </div>
  );
}
