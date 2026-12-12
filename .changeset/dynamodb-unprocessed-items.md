---
"@opennextjs/aws": patch
---

fix: resend unprocessed items in the dynamodb-nextMode tag cache

DynamoDB can return part of a batch in `UnprocessedItems` or `UnprocessedKeys` when it throttles. The `dynamodb-nextMode` tag cache ignored both, so a partial write was treated as complete and `revalidateTag` returned normally while some tags were never marked revalidated. On the read side, a key left unprocessed was cached as `null`, so the tag was treated as never revalidated for the rest of the request.

Both paths now resend the unprocessed work, up to `MAX_DYNAMO_UNPROCESSED_RETRIES` (5) times, and throw a `RecoverableError` if the batch never drains. A tag is only cached once its key was actually processed.
