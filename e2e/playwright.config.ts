import { defineConfig, devices } from "@playwright/test";

/**
 * Full-browser user-journey tier: real Chromium, real WebSockets, against
 * a real running instance — either the production Cloud Run deploy (CI,
 * right after it goes live) or a local dev server. Deliberately thin:
 * the fast Vitest tiers (frontend + backend, both with real functional
 * coverage of their own layer) already cover edge cases and rejections in
 * seconds; this tier only exists to prove the pieces work together
 * end-to-end, so it stays to a handful of whole-game journeys.
 */
export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "on-first-retry",
    video: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
