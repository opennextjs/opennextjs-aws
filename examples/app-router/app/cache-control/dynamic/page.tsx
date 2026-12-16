import { connection } from "next/server";

// `next.config` sets a cacheable `Cache-Control` on this path, it replaces the Next.js default.
export default async function Page() {
  await connection();
  return <p>Time: {new Date().toISOString()}</p>;
}
