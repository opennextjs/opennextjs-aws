import type {
  GetStaticPathsResult,
  GetStaticPropsContext,
  GetStaticPropsResult,
} from "next";

import { isFoundKey } from "@/lib/until-key";

type Props = { record: string };

export async function getStaticPaths(): Promise<GetStaticPathsResult> {
  return { paths: [], fallback: "blocking" };
}

export async function getStaticProps({
  params,
}: GetStaticPropsContext<{ key: string }>): Promise<
  GetStaticPropsResult<Props>
> {
  const key = params?.key ?? "";
  if (!isFoundKey(key)) {
    return { notFound: true, revalidate: 1 };
  }
  return { props: { record: key }, revalidate: 1 };
}

export default function Page({ record }: Props) {
  return <h1 data-testid="record">{record}</h1>;
}
