import type { GetServerSideProps, InferGetServerSidePropsType } from "next";

// The middleware sets `Cache-Control: private, no-store` on this path, it must not be replaced.
export const getServerSideProps = (async ({ res }) => {
  res.setHeader("Cache-Control", "public, s-maxage=60");
  return { props: { time: new Date().toISOString() } };
}) satisfies GetServerSideProps<{ time: string }>;

export default function Page({
  time,
}: InferGetServerSidePropsType<typeof getServerSideProps>) {
  return <p>Time: {time}</p>;
}
