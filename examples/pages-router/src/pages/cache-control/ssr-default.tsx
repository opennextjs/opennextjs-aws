import type { GetServerSideProps, InferGetServerSidePropsType } from "next";

// `next.config` sets a cacheable `Cache-Control` on this path, it replaces the Next.js default.
export const getServerSideProps = (async () => {
  return { props: { time: new Date().toISOString() } };
}) satisfies GetServerSideProps<{ time: string }>;

export default function Page({
  time,
}: InferGetServerSidePropsType<typeof getServerSideProps>) {
  return <p>Time: {time}</p>;
}
