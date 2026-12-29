import { describe, expect, it, afterEach } from "vitest";
import { isEnabled } from "../../src/flags/flags.js";

describe("flags", () => {
  const originalEnv = process.env.FEATURE_FLAGS_ENABLED;

  afterEach(() => {
    process.env.FEATURE_FLAGS_ENABLED = originalEnv;
  });

  it("reports a flag enabled only when it's in FEATURE_FLAGS_ENABLED", () => {
    process.env.FEATURE_FLAGS_ENABLED = "hello-world-greeting";
    expect(isEnabled("hello-world-greeting")).toBe(true);
    expect(isEnabled("some-other-flag")).toBe(false);
  });

  it("treats an unset env var as no flags enabled", () => {
    delete process.env.FEATURE_FLAGS_ENABLED;
    expect(isEnabled("hello-world-greeting")).toBe(false);
  });
});
