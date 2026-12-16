import { runInNewContext } from "node:vm";

import { describe, expect, test, vi } from "vitest";

import { patchCode } from "@opennextjs/aws/build/patch/astCodePatcher.js";
import {
  createRule,
  forwardOnceRule,
  getAppPages,
  getForwardedPathExpression,
  getForwardedPaths,
  getUnreachablePages,
  patchForwardedActionPath,
} from "@opennextjs/aws/build/patch/patches/patchForwardedActionPath.js";
import { hasRouteParamPlaceholder } from "@opennextjs/aws/core/routing/routeParamPlaceholder.js";
import { computePatchDiff } from "./util.js";

// The route `hasRouteParamPlaceholder` matches the forwarded path against
vi.mock("@opennextjs/aws/core/routing/routeMatcher.js", () => ({
  dynamicRouteMatcher: vi.fn(() => [
    { route: "/items/[id]/edit", type: "app" },
  ]),
}));

// source: next@16.4.6 dist/compiled/next-server/app-page.runtime.prod.js
const minifiedForward = `async function tQ(e,t,r,n,a,i){if(!r)throw Error("Invariant: Missing \`host\` header from a forwarded Server Actions request.");let s=tY(e,t);s.set("x-action-forwarded","1");let o=process.env.__NEXT_PRIVATE_ORIGIN;if(void 0===o){let t=(0,R.Ny)(e,"initURL");if(void 0!==t)try{o=new URL(t).origin}catch(e){throw Error("Could not determine origin for forwarded Server Actions request. This can happen if port or hostname are not configured for this server.",{cause:e})}else throw new Y.z("Missing initURL")}let l=new URL(\`\${o}\${a}\${n}\`);try{var u,c;let r;{let t=(0,R.Ny)(e,"actionBody");t?(r=new Uint8Array(t),s.delete(tr.gs),s.delete(tr.T8)):r=e.stream()}let n=await fetch(l,{method:"POST",body:r,duplex:"half",headers:s,redirect:"manual",next:{internal:1}});if(null==(u=n.headers.get("content-type"))?void 0:u.startsWith(ej.al)){for(let[e,r]of n.headers)tU.includes(e)||t.setHeader(e,r);return new tl(n.body)}if(null==(c=n.body)||c.cancel(),"1"===n.headers.get(ej.Ic)){t.setHeader(ej.Ic,"1"),t.setHeader("content-type","text/plain");let e=tX(i);return t.statusCode=e,Z.fromStatic(tK(e),"text/plain")}}catch(e){console.error("failed to forward action response",e)}return Z.fromStatic("{}",tr.U2)}`;

/**
 * Runs the forwarding function of the minified runtime.
 *
 * @returns the URL the action is forwarded to
 */
async function getForwardedUrl(
  code: string,
  { basePath, workerPathname }: { basePath: string; workerPathname: string },
): Promise<URL> {
  const fetch = vi.fn(async (_url: URL) => new Response(null));
  const forward = runInNewContext(`(${code})`, {
    URL,
    fetch,
    process: { env: { __NEXT_PRIVATE_ORIGIN: "https://example.com" } },
    // `getForwardedHeaders`
    tY: () => new Headers(),
    // `getRequestMeta`
    R: { Ny: () => undefined },
    ej: {},
    tr: {},
    Z: { fromStatic: (body: string) => body },
  });
  await forward(
    { stream: () => null },
    {},
    "example.com",
    workerPathname,
    basePath,
    "action-id",
  );
  expect(fetch).toHaveBeenCalledOnce();
  return fetch.mock.calls[0][0];
}

// source: routes-manifest.json of next@16.4.5, in the order of the manifest
const routes = {
  id: { page: "/docs/[id]", regex: "^/docs/([^/]+?)(?:/)?$" },
  idSub: {
    page: "/docs/[id]/[sub]",
    regex: "^/docs/([^/]+?)/([^/]+?)(?:/)?$",
  },
  idRest: {
    page: "/docs/[id]/[...rest]",
    regex: "^/docs/([^/]+?)/(.+?)(?:/)?$",
  },
  catchAll: { page: "/docs/[...slug]", regex: "^/docs/(.+?)(?:/)?$" },
  optionalCatchAll: {
    page: "/docs/[[...slug]]",
    regex: "^/docs(?:/(.+?))?(?:/)?$",
  },
  itemEdit: {
    page: "/items/[id]/edit",
    regex: "^/items/([^/]+?)/edit(?:/)?$",
  },
  langItem: {
    page: "/[lang]/items/[id]",
    regex: "^/([^/]+?)/items/([^/]+?)(?:/)?$",
  },
  bracketedStatic: {
    page: "/guide[beta]/[id]",
    regex: "^/guide\\[beta\\]/([^/]+?)(?:/)?$",
  },
};

type Routes = Parameters<typeof getForwardedPaths>[0];

// The pages of an app where every route is an App Router page
const allPages = ({ static: staticRoutes, dynamic }: Routes) =>
  new Set([...staticRoutes, ...dynamic].map(({ page }) => page));

// The placeholder, `n` times
const placeholders = (n: number) =>
  Array.from({ length: n }, () => "_forwarded-action").join("/");

describe("getAppPages", () => {
  test("the pages, not the route handlers", () => {
    expect(
      getAppPages({
        "/page": "/",
        "/(shop)/items/[id]/page": "/items/[id]",
        "/api/items/route": "/api/items",
      }),
    ).toEqual(new Set(["/", "/items/[id]"]));
  });
});

describe("getForwardedPaths", () => {
  test.each([
    {
      name: "dynamic segments",
      dynamicRoutes: [routes.itemEdit, routes.langItem],
      paths: {
        "/items/[id]/edit": "/items/_forwarded-action/edit",
        "/[lang]/items/[id]": "/_forwarded-action/items/_forwarded-action",
      },
    },
    {
      name: "a static segment containing brackets",
      dynamicRoutes: [routes.bracketedStatic],
      paths: { "/guide[beta]/[id]": "/guide[beta]/_forwarded-action" },
    },
    {
      name: "dynamic segments prefixed by an interception marker",
      dynamicRoutes: [
        {
          page: "/albums/(.)[album]",
          regex: "^/albums/\\(\\.\\)([^/]+?)(?:/)?$",
        },
        {
          page: "/albums/(.)[album]/[song]",
          regex: "^/albums/\\(\\.\\)([^/]+?)/([^/]+?)(?:/)?$",
        },
        {
          page: "/a/(..)(..)[id]",
          regex: "^/a/\\(\\.\\.\\)\\(\\.\\.\\)([^/]+?)(?:/)?$",
        },
      ],
      paths: {
        "/albums/(.)[album]": "/albums/(.)_forwarded-action",
        "/albums/(.)[album]/[song]":
          "/albums/(.)_forwarded-action/_forwarded-action",
        "/a/(..)(..)[id]": "/a/(..)(..)_forwarded-action",
      },
    },
    {
      name: "a catch-all without sibling",
      dynamicRoutes: [routes.catchAll],
      paths: { "/docs/[...slug]": `/docs/${placeholders(1)}` },
    },
    {
      name: "a catch-all with a [id] sibling",
      dynamicRoutes: [routes.id, routes.catchAll],
      paths: {
        "/docs/[id]": `/docs/${placeholders(1)}`,
        "/docs/[...slug]": `/docs/${placeholders(2)}`,
      },
    },
    {
      name: "an optional catch-all with a [id] sibling",
      dynamicRoutes: [routes.id, routes.optionalCatchAll],
      paths: {
        "/docs/[id]": `/docs/${placeholders(1)}`,
        "/docs/[[...slug]]": `/docs/${placeholders(2)}`,
      },
    },
    {
      name: "a catch-all with a [id]/[sub] sibling",
      dynamicRoutes: [routes.idSub, routes.catchAll],
      paths: {
        "/docs/[id]/[sub]": `/docs/${placeholders(2)}`,
        "/docs/[...slug]": `/docs/${placeholders(1)}`,
      },
    },
    {
      name: "a catch-all with a [id]/[...rest] sibling",
      dynamicRoutes: [routes.idRest, routes.catchAll],
      paths: {
        "/docs/[id]/[...rest]": `/docs/${placeholders(2)}`,
        "/docs/[...slug]": `/docs/${placeholders(1)}`,
      },
    },
    {
      name: "a catch-all with [id] and [id]/[sub] siblings",
      dynamicRoutes: [routes.id, routes.idSub, routes.catchAll],
      paths: {
        "/docs/[id]": `/docs/${placeholders(1)}`,
        "/docs/[id]/[sub]": `/docs/${placeholders(2)}`,
        "/docs/[...slug]": `/docs/${placeholders(3)}`,
      },
    },
    {
      name: "a catch-all that no path reaches",
      dynamicRoutes: [routes.id, routes.idRest, routes.catchAll],
      paths: {
        "/docs/[id]": `/docs/${placeholders(1)}`,
        "/docs/[id]/[...rest]": `/docs/${placeholders(2)}`,
        "/docs/[...slug]": `/docs/${placeholders(1)}`,
      },
    },
    {
      name: "a catch-all after a dynamic segment",
      dynamicRoutes: [
        { page: "/[lang]/docs/[id]", regex: "^/([^/]+?)/docs/([^/]+?)(?:/)?$" },
        {
          page: "/[lang]/docs/[...slug]",
          regex: "^/([^/]+?)/docs/(.+?)(?:/)?$",
        },
      ],
      paths: {
        "/[lang]/docs/[id]": `/${placeholders(1)}/docs/${placeholders(1)}`,
        "/[lang]/docs/[...slug]": `/${placeholders(1)}/docs/${placeholders(2)}`,
      },
    },
  ])("$name", ({ dynamicRoutes, paths }) => {
    const appRoutes = { static: [], dynamic: dynamicRoutes };

    expect(getForwardedPaths(appRoutes, allPages(appRoutes))).toEqual(paths);
  });

  test("only for App Router pages, the other routes are still matched", () => {
    // `/docs/[id]` is a Pages Router page
    expect(
      getForwardedPaths(
        { static: [], dynamic: [routes.id, routes.catchAll] },
        new Set(["/docs/[...slug]"]),
      ),
    ).toEqual({ "/docs/[...slug]": `/docs/${placeholders(2)}` });
  });

  test("a catch-all shadowed by a deeper static route", () => {
    const appRoutes = {
      static: [
        {
          page: `/docs/${placeholders(2)}`,
          regex: "^/docs/_forwarded\\-action/_forwarded\\-action(?:/)?$",
        },
      ],
      dynamic: [routes.id, routes.catchAll],
    };

    expect(
      getForwardedPaths(appRoutes, new Set(["/docs/[id]", "/docs/[...slug]"])),
    ).toEqual({
      "/docs/[id]": `/docs/${placeholders(1)}`,
      "/docs/[...slug]": `/docs/${placeholders(3)}`,
    });
  });

  test("with trailingSlash, every path ends with a slash", () => {
    const appRoutes = {
      static: [
        { page: "/", regex: "^/(?:/)?$" },
        { page: "/items/new", regex: "^/items/new(?:/)?$" },
      ],
      dynamic: [routes.id, routes.catchAll],
    };

    expect(
      getForwardedPaths(appRoutes, allPages(appRoutes), {
        trailingSlash: true,
      }),
    ).toEqual({
      "/items/new": "/items/new/",
      "/docs/[id]": `/docs/${placeholders(1)}/`,
      "/docs/[...slug]": `/docs/${placeholders(2)}/`,
    });
  });

  // `/docs/v1.2/` is redirected to `/docs/v1.2`, a forwarded Server Action would get the redirect
  test("with trailingSlash, no slash is added to a path whose last segment looks like a file", () => {
    const appRoutes = {
      static: [
        { page: "/docs/v1.2", regex: "^/docs/v1\\.2(?:/)?$" },
        { page: "/v1.2/new", regex: "^/v1\\.2/new(?:/)?$" },
      ],
      dynamic: [],
    };

    expect(
      getForwardedPaths(appRoutes, allPages(appRoutes), {
        trailingSlash: true,
      }),
    ).toEqual({ "/v1.2/new": "/v1.2/new/" });
  });

  test.each([
    { config: { basePath: "/base" }, path: "" },
    { config: { basePath: "/base", trailingSlash: true }, path: "/" },
    {
      config: { basePath: "/base", skipTrailingSlashRedirect: true },
      path: "/",
    },
    { config: {}, path: "/" },
  ])(
    "the root page is forwarded to `$path` with $config",
    ({ config, path }) => {
      const appRoutes = {
        static: [{ page: "/", regex: "^/(?:/)?$" }],
        dynamic: [],
      };

      const paths = getForwardedPaths(appRoutes, allPages(appRoutes), config);

      expect(paths["/"] ?? "/").toBe(path);
    },
  );

  test("with trailingSlash and skipTrailingSlashRedirect, no slash is added", () => {
    const appRoutes = {
      static: [{ page: "/items/new", regex: "^/items/new(?:/)?$" }],
      dynamic: [routes.id],
    };

    expect(
      getForwardedPaths(appRoutes, allPages(appRoutes), {
        trailingSlash: true,
        skipTrailingSlashRedirect: true,
      }),
    ).toEqual({ "/docs/[id]": `/docs/${placeholders(1)}` });
  });
});

describe("getUnreachablePages", () => {
  test("no page for a regular app", () => {
    const routesWithSiblings = {
      static: [{ page: "/items/new", regex: "^/items/new(?:/)?$" }],
      dynamic: [routes.id, routes.idSub, routes.catchAll],
    };

    expect(
      getUnreachablePages(
        routesWithSiblings,
        getForwardedPaths(routesWithSiblings, allPages(routesWithSiblings)),
      ),
    ).toEqual([]);
  });

  test("a catch-all shadowed by its siblings", () => {
    const shadowed = {
      static: [],
      dynamic: [routes.id, routes.idRest, routes.catchAll],
    };

    expect(
      getUnreachablePages(
        shadowed,
        getForwardedPaths(shadowed, allPages(shadowed)),
      ),
    ).toEqual([
      {
        page: "/docs/[...slug]",
        path: "/docs/_forwarded-action",
        routedTo: "/docs/[id]",
      },
    ]);
  });

  test("a static page named after the placeholder", () => {
    const collision = {
      static: [
        {
          page: "/docs/_forwarded-action",
          regex: "^/docs/_forwarded\\-action(?:/)?$",
        },
      ],
      dynamic: [routes.id],
    };

    expect(
      getUnreachablePages(
        collision,
        getForwardedPaths(collision, allPages(collision)),
      ),
    ).toEqual([
      {
        page: "/docs/[id]",
        path: "/docs/_forwarded-action",
        routedTo: "/docs/_forwarded-action",
      },
    ]);
  });

  test("no page for the root page with a basePath", () => {
    const appRoutes = {
      static: [{ page: "/", regex: "^/(?:/)?$" }],
      dynamic: [],
    };

    expect(
      getUnreachablePages(
        appRoutes,
        getForwardedPaths(appRoutes, allPages(appRoutes), {
          basePath: "/base",
        }),
      ),
    ).toEqual([]);
  });

  test("no page for a catch-all of the Pages Router", () => {
    const shadowed = {
      static: [],
      dynamic: [routes.id, routes.idRest, routes.catchAll],
    };
    const appPages = new Set(["/docs/[id]", "/docs/[id]/[...rest]"]);

    expect(
      getUnreachablePages(shadowed, getForwardedPaths(shadowed, appPages)),
    ).toEqual([]);
  });

  test("the patch warns once per build about the unreachable pages", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // The manifests of a build
    const getManifests = () => ({
      routesManifest: {
        routes: {
          static: [],
          dynamic: [routes.id, routes.idRest, routes.catchAll],
        },
      },
      appPathRoutesManifest: {
        "/docs/[id]/page": "/docs/[id]",
        "/docs/[id]/[...rest]/page": "/docs/[id]/[...rest]",
        "/docs/[...slug]/page": "/docs/[...slug]",
      },
      config: {},
    });
    const [patch] = patchForwardedActionPath.patches;
    const applyPatch = (manifests: ReturnType<typeof getManifests>) =>
      patch.patchCode({
        code: minifiedForward,
        manifests,
      } as unknown as Parameters<typeof patch.patchCode>[0]);

    // The patch is applied to several files of a build
    const manifests = getManifests();
    await applyPatch(manifests);
    await applyPatch(manifests);

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0].join(" ")).toContain(
      "- /docs/[...slug]: /docs/_forwarded-action is routed to /docs/[id]",
    );

    // Another build
    await applyPatch(getManifests());

    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

// The paths of an app, as returned by `getForwardedPaths`
const paths = {
  "/items/[id]/edit": "/items/_forwarded-action/edit",
  "/$PATHNAME/[id]": "/$PATHNAME/_forwarded-action",
};
const rule = createRule(paths);

describe("patchForwardedActionPath", () => {
  test("the unpatched runtime forwards to the route pattern, which the routing layer rejects", async () => {
    const url = await getForwardedUrl(minifiedForward, {
      basePath: "",
      workerPathname: "/items/[id]/edit",
    });

    expect(url.href).toBe("https://example.com/items/[id]/edit");
    expect(hasRouteParamPlaceholder(url.pathname)).toBe(true);
  });

  test("the patched runtime forwards to a path the routing layer accepts", async () => {
    const url = await getForwardedUrl(patchCode(minifiedForward, rule), {
      basePath: "",
      workerPathname: "/items/[id]/edit",
    });

    expect(url.href).toBe("https://example.com/items/_forwarded-action/edit");
    expect(hasRouteParamPlaceholder(url.pathname)).toBe(false);
  });

  test.each([
    {
      name: "a route containing a `$` to its path",
      workerPathname: "/$PATHNAME/[id]",
      path: "/$PATHNAME/_forwarded-action",
    },
    {
      name: "a route without path as it is",
      workerPathname: "/items/new",
      path: "/items/new",
    },
  ])("the patched runtime forwards $name", async ({ workerPathname, path }) => {
    const url = await getForwardedUrl(patchCode(minifiedForward, rule), {
      basePath: "/base",
      workerPathname,
    });

    expect(url.pathname).toBe(`/base${path}`);
  });

  test("the patched runtime forwards the root page to an empty path", async () => {
    const url = await getForwardedUrl(
      patchCode(minifiedForward, createRule({ "/": "" })),
      { basePath: "/base", workerPathname: "/" },
    );

    expect(url.href).toBe("https://example.com/base");
  });

  test("only the path is rewritten in minified code", () => {
    expect(patchCode(minifiedForward, rule)).toBe(
      minifiedForward.replace(
        "new URL(`${o}${a}${n}`)",
        `new URL(\`\${o}\${a}\${${getForwardedPathExpression("n", paths)}}\`)`,
      ),
    );
  });

  test("on unminified code", () => {
    // source: next@16.4.6 dist/server/app-render/action-handler.js (shortened)
    const code = `async function createForwardedActionResponse(req, res, host, workerPathname, basePath, actionId) {
    const forwardedHeaders = getForwardedHeaders(req, res);
    // indicate that this action request was forwarded from another worker
    forwardedHeaders.set('x-action-forwarded', '1');
    let origin = process.env.__NEXT_PRIVATE_ORIGIN;
    const fetchUrl = new URL(\`\${origin}\${basePath}\${workerPathname}\`);
    return fetch(fetchUrl, { method: 'POST', headers: forwardedHeaders });
}
`;

    expect(
      computePatchDiff("action-handler.js", code, rule),
    ).toMatchInlineSnapshot(`
      "Index: action-handler.js
      ===================================================================
      --- action-handler.js
      +++ action-handler.js
      @@ -2,7 +2,7 @@
           const forwardedHeaders = getForwardedHeaders(req, res);
           // indicate that this action request was forwarded from another worker
           forwardedHeaders.set('x-action-forwarded', '1');
           let origin = process.env.__NEXT_PRIVATE_ORIGIN;
      -    const fetchUrl = new URL(\`\${origin}\${basePath}\${workerPathname}\`);
      +    const fetchUrl = new URL(\`\${origin}\${basePath}\${({"/items/[id]/edit":"/items/_forwarded-action/edit","/\\u0024PATHNAME/[id]":"/\\u0024PATHNAME/_forwarded-action"})[workerPathname] ?? workerPathname}\`);
           return fetch(fetchUrl, { method: 'POST', headers: forwardedHeaders });
       }
      "
    `);
  });

  test("does not patch the request following a redirect", () => {
    // source: next@16.4.6 dist/compiled/next-server/app-page.runtime.prod.js (shortened)
    const code = `async function tZ(e,t,r,n,a,i,s,o){let n=tY(e,t);n.set(ej.hY,"1");let a=process.env.__NEXT_PRIVATE_ORIGIN;let i=new URL(\`\${a}\${l.pathname}\${l.search}\`);return fetch(i,{method:"GET",headers:n,next:{internal:1}})}`;

    expect(patchCode(code, rule)).toBe(code);
  });

  test("does not patch a URL built outside of the forwarding function", () => {
    const code = `function f(a,b,c){return new URL(\`\${a}\${b}\${c}\`)}function g(h){h.set("x-action-forwarded","1")}`;

    expect(patchCode(code, rule)).toBe(code);
  });

  test("does not patch already patched code", () => {
    const patched = patchCode(minifiedForward, rule);

    expect(patchCode(patched, rule)).toBe(patched);
  });
});

describe("forwardOnceRule", () => {
  test("does not forward a request that was already forwarded", () => {
    // source: next@15.5.29 dist/compiled/next-server/app-page.runtime.prod.js (shortened)
    const code = `async function tq(e,t,r){let g=e.headers["next-action"];if(g){let r=t3(g,m,p);if(r)return{type:"done",result:await t8(e,t,k,r,u.renderOpts.basePath)}}try{return await x()}catch(e){if(f)return{type:"done",result:await tR(e,t,k,u)}}}`;

    expect(patchCode(code, forwardOnceRule)).toBe(
      code.replace(
        "if(r)return",
        'if(r && !e.headers["x-action-forwarded"])return',
      ),
    );
  });

  test("on unminified code", () => {
    // source: next@15.5.29 dist/server/app-render/action-handler.js (shortened)
    const code = `if (actionId) {
    const forwardedWorker = selectWorkerForForwarding(actionId, page, serverActionsManifest);
    if (forwardedWorker) {
        return {
            type: 'done',
            result: await createForwardedActionResponse(req, res, host, forwardedWorker, ctx.renderOpts.basePath)
        };
    }
}`;

    expect(patchCode(code, forwardOnceRule)).toContain(
      `if (forwardedWorker && !req.headers["x-action-forwarded"]) {`,
    );
  });

  test("does not patch already patched code", () => {
    const code = `if(r)return{type:"done",result:await t8(e,t,k,r,u.renderOpts.basePath)}`;
    const patched = patchCode(code, forwardOnceRule);

    expect(patchCode(patched, forwardOnceRule)).toBe(patched);
  });
});
