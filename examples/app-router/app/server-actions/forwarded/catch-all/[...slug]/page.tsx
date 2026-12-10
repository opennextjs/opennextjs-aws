import Editor from "../../editor";
import { saveDocDraft } from "../actions";

// For: serverActions.test.ts
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string[] }>;
}) {
  const { slug } = await params;
  return (
    <div>
      <h1>Edit doc {slug.join("/")}</h1>
      <Editor
        id={slug.join("/")}
        href={`/server-actions/forwarded/catch-all/${slug[0]}`}
        save={saveDocDraft}
      />
    </div>
  );
}
