---
"@opennextjs/aws": patch
---

fix: write a tag again when it is revalidated more than once in a request

The tag writes of a request were deduplicated by tag only, so a second `revalidateTag`, `revalidatePath` or `updateTag` for the same tag was ignored.
When the second call was made in `after()`, entries cached since the first call were served as fresh with outdated data.
