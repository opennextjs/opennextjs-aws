"use server";

// For: serverActions.test.ts, only bundled with the prerendered edit page
export async function saveStaticDraft(id: string, draft: string) {
  return `Saved draft of static item ${id}: ${draft}`;
}
