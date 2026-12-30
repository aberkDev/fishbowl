/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Binds the dev server to all network interfaces (not just localhost)
  // so phones on the same Wi-Fi as the host machine can open it by that
  // machine's LAN IP — printed in the "Network:" line `npm run dev`
  // shows on startup. See src/lib/backendUrl.ts for the matching piece
  // on the backend API/WS side.
  server: {
    host: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
    // JUnit output feeds the CI workflow's test-report step, which
    // publishes every test case's name/result as a readable GitHub Check
    // and job summary — not just a pass/fail count.
    reporters: ["default", "junit"],
    outputFile: { junit: "./test-results/junit.xml" },
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      // main.tsx is ReactDOM bootstrap — glue, not logic. src/three/**
      // needs a real WebGL context (jsdom has none); it's verified by
      // eye and by the full-integration (Playwright, real browser) tier,
      // not meaningfully unit-testable here.
      exclude: ["src/main.tsx", "src/vite-env.d.ts", "src/three/**"],
      // See backend/vitest.config.ts for the same rationale: modest and
      // honest at walking-skeleton stage, ratchet up as real UI lands.
      // `functions` is lower because createRoom()'s callback and the
      // GoogleLogin onSuccess handler are exercised by a real OAuth
      // round-trip, not this tier — that's the full-integration
      // (Playwright) suite's job per the test strategy.
      thresholds: {
        lines: 60,
        statements: 60,
        functions: 50,
        branches: 60,
      },
    },
  },
});
