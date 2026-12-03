/**
 * Replaces each dynamic segment in the path of a forwarded Server Action request.
 *
 * Next.js forwards a Server Action to the route pattern of the page bundling it (i.e.
 * `/items/[id]/edit`), see `patchForwardedActionPath`. A static segment of an App Router page can
 * not start with an underscore unless escaped with `%5F` (a leading `_` marks a private folder;
 * `getUnreachablePages` warns on collisions).
 */
export const FORWARDED_ACTION_PLACEHOLDER = "_forwarded-action";
