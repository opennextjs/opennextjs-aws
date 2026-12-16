import type { NextApiRequest, NextApiResponse } from "next";

// `next.config` sets a cacheable `Cache-Control` on this path.
export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.setHeader(
    "Cache-Control",
    "private, no-cache, no-store, max-age=0, must-revalidate",
  );
  res.status(200).json({ user: "me" });
}
