import { defineConfig } from "@playwright/test";

export default defineConfig({
  // The deployed tests mostly wait on the network and on ISR timers so they can use more workers than CPUs
  workers: process.env.E2E_WORKERS
    ? Number(process.env.E2E_WORKERS)
    : undefined,
  projects: [
    {
      name: "appRouter",
      testMatch: ["tests/appRouter/*.test.ts"],
      use: {
        baseURL: process.env.APP_ROUTER_URL || "http://localhost:3001",
      },
    },
    {
      name: "pagesRouter",
      testMatch: ["tests/pagesRouter/*.test.ts"],
      use: {
        baseURL: process.env.PAGES_ROUTER_URL || "http://localhost:3002",
      },
    },
    {
      name: "appPagesRouter",
      testMatch: ["tests/appPagesRouter/*.test.ts"],
      use: {
        baseURL: process.env.APP_PAGES_ROUTER_URL || "http://localhost:3003",
      },
    },
    {
      name: "cacheComponents",
      testMatch: ["tests/cacheComponents/*.test.ts"],
      use: {
        baseURL:
          process.env.CACHE_COMPONENTS_APP_URL || "http://localhost:3004",
      },
    },
  ],
});
