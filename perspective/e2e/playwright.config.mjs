import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.mjs",
  workers: 1,
  retries: 0,
  timeout: 120000,
  reporter: [["list"]],
  outputDir: ".results",
  use: {
    viewport: { width: 1200, height: 800 },
    launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"], ...(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {}) },
  },
});
