"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export default function Editor({
  id,
  href,
  save,
}: {
  id: string;
  // The page to navigate to, it does not bundle `save`
  href: string;
  save: (id: string, draft: string) => Promise<string>;
}) {
  const draft = useRef("");
  // Enabled once hydrated, so that the draft is tracked and the link navigates on the client.
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => setHydrated(true), []);

  // The draft is saved when the editor unmounts. After a client navigation the action is posted
  // to the new page, which does not bundle it.
  useEffect(() => {
    return () => {
      save(id, draft.current);
    };
  }, [id, save]);

  return (
    <div>
      <textarea
        aria-label="Draft"
        disabled={!hydrated}
        onChange={(e) => {
          draft.current = e.target.value;
        }}
      />
      <Link href={href}>Back</Link>
    </div>
  );
}
