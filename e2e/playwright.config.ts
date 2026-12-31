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
  // Generous on purpose: these hit a real deployed Cloud Run instance
  // (not a mock or a local dev server), and a journey with several
  // simulated players each doing their own real WebSocket round trip
  // before the next step can compound well past what a snappy local
  // run would need.
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/junit.xml" }]]
    : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    trace: "on-first-retry",
    video: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
