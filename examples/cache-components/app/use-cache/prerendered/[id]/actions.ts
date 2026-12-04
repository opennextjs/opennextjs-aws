"use server";

import { updateTag } from "next/cache";

export async function updatePrerenderedTag(formData: FormData) {
  updateTag(`prerendered-${formData.get("id")}`);
}
