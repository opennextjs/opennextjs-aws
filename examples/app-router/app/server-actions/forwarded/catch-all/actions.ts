"use server";

// For: serverActions.test.ts, only bundled with the catch-all page
export async function saveDocDraft(slug: string, draft: string) {
  return `Saved draft of doc ${slug}: ${draft}`;
}
