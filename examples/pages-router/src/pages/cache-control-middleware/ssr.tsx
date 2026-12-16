import type { GetServerSideProps, InferGetServerSidePropsType } from "next";

// The middleware sets a cacheable `Cache-Control` on this path.
export const getServerSideProps = (async ({ res }) => {
  res.setHeader("Cache-Control", "private, no-store");
  return { props: { time: new Date().toISOString() } };
}) satisfies GetServerSideProps<{ time: string }>;

export default function Page({
  time,
}: InferGetServerSidePropsType<typeof getServerSideProps>) {
  return <p>Time: {time}</p>;
}
