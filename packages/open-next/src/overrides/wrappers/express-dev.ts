import path from "node:path";
import express from "express";

import { NextConfig } from "config/index";
import { writeResponseHead } from "http/framing";
import type { StreamCreator } from "types/open-next.js";
import type { WrapperHandler } from "types/overrides.js";
import { getMonorepoRelativePath } from "utils/normalize-path";

const wrapper: WrapperHandler = async (handler, converter) => {
  const app = express();
  // We disable this cause we wanna use it ourself
  // https://stackoverflow.com/a/13055495/16587222
  app.disable("x-powered-by");
  // To serve static assets
  const basePath = NextConfig.basePath ?? "";
  app.use(
    basePath,
    express.static(path.join(getMonorepoRelativePath(), "assets"), {
      // By default, a directory is redirected to its path with a trailing slash, which the
      // handler might redirect back (i.e. the basePath, or a page named as a `public` folder).
      redirect: false,
    }),
  );

  const imageHandlerPath = path.join(
    getMonorepoRelativePath(),
    "image-optimization-function/index.mjs",
  );

  const imageHandler = await import(imageHandlerPath).then((m) => m.handler);

  app.all(`${NextConfig.basePath ?? ""}/_next/image`, async (req, res) => {
    const internalEvent = await converter.convertFrom(req);
    const streamCreator: StreamCreator = {
      writeHeaders: (prelude) => {
        return writeResponseHead(
          res,
          req.method,
          prelude.statusCode,
          prelude.headers,
        );
      },
    };
    await imageHandler(internalEvent, { streamCreator });
  });

  app.all("*paths", async (req, res) => {
    if (req.protocol === "http" && req.hostname === "localhost") {
      // This is used internally by Next.js to send requests to its own origin (i.e. a forwarded Server Action).
      // The port is the one of the server, the `Host` header is not trusted (`localhost:@example.com` passes the check).
      process.env.__NEXT_PRIVATE_ORIGIN = `http://localhost:${req.socket.localPort}`;
      // This is to make `next-auth` and other libraries that rely on this header to work locally out of the box.
      req.headers["x-forwarded-proto"] = req.protocol;
    }
    const internalEvent = await converter.convertFrom(req);

    const abortController = new AbortController();

    const streamCreator: StreamCreator = {
      writeHeaders: (prelude) => {
        res.setHeader("Set-Cookie", prelude.cookies);
        return writeResponseHead(
          res,
          req.method,
          prelude.statusCode,
          prelude.headers,
        );
      },
      onFinish: () => {},
      abortSignal: abortController.signal,
    };

    res.on("close", () => {
      abortController.abort();
    });

    await handler(internalEvent, { streamCreator });
  });

  const server = app.listen(
    Number.parseInt(process.env.PORT ?? "3000", 10),
    () => {
      console.log(`Server running on port ${process.env.PORT ?? 3000}`);
    },
  );

  app.on("error", (err) => {
    console.error("error", err);
  });

  return () => {
    server.close();
  };
};

export default {
  wrapper,
  name: "expresss-dev",
  supportStreaming: true,
};
