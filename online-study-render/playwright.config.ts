import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  use: { baseURL: "http://127.0.0.1:8799", trace: "retain-on-failure", channel: "msedge" },
  webServer: { command: "npm run build && tsx scripts/start-mock-server.ts", url: "http://127.0.0.1:8799/api/health", reuseExistingServer: false, timeout: 120_000 }
});
