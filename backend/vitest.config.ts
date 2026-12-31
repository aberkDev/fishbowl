import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // JUnit output feeds the CI workflow's test-report step, which
    // publishes every test case's name/result as a readable GitHub Check
    // and job summary — not just a pass/fail count.
    reporters: ["default", "junit"],
    outputFile: { junit: "./test-results/junit.xml" },
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts"],
      // server.ts (process bootstrap) and otel.ts (SDK wiring) are
      // integration glue, not logic — excluded from the gate rather than
      // written around with meaningless tests. Everything else counts.
      // Ambient type declarations (e.g. db/migrate-mongo.d.ts) have no
      // runtime statements to cover at all — v8 reports them as 0%
      // rather than N/A, which is just noise, not a real gap.
      exclude: ["**/server.ts", "**/observability/otel.ts", "**/*.d.ts"],
      // Deliberately modest at walking-skeleton stage — ratchet this up
      // as real game logic lands. The point is to gate regressions now,
      // not to pretend untested code is tested. `functions` sits lower
      // because db/mongo.ts's collection accessors are thin wiring that
      // stays unexercised until the routes calling them are implemented
      // (today they're all still NOT_IMPLEMENTED stubs).
      thresholds: {
        lines: 60,
        statements: 60,
        functions: 50,
        branches: 60,
      },
    },
  },
});
