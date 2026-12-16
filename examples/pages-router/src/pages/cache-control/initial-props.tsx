import type { NextPage } from "next";

// `next.config` sets a cacheable `Cache-Control` on this path.
const Page: NextPage<{ time: string }> = ({ time }) => <p>Time: {time}</p>;

Page.getInitialProps = async ({ res }) => {
  res?.setHeader("Cache-Control", "private, no-store");
  return { time: new Date().toISOString() };
};

export default Page;
