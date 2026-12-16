import type { NextApiRequest, NextApiResponse } from "next";

export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.setDraftMode({ enable: true });
  res.status(200).end("draft mode enabled");
}
