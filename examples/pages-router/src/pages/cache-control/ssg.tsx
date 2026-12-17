import type { GetStaticProps, InferGetStaticPropsType } from "next";

// `next.config` sets a cacheable `Cache-Control` on this path.
export const getStaticProps = (async ({ draftMode }) => {
  return { props: { draft: Boolean(draftMode) } };
}) satisfies GetStaticProps<{ draft: boolean }>;

export default function Page({
  draft,
}: InferGetStaticPropsType<typeof getStaticProps>) {
  return <p data-testid="draft">{draft ? "draft" : "published"}</p>;
}
