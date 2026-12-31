import { defineConfig } from "@playwright/test";

const port = 3413;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  use: {
    baseURL,
    browserName: "chromium",
    viewport: { width: 1024, height: 768 },
    acceptDownloads: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `node scripts/copy-occt-wasm.mjs && node scripts/copy-manifold.mjs && node node_modules/next/dist/bin/next dev apps/web --port ${port}`,
    cwd: process.cwd(),
    url: baseURL,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
