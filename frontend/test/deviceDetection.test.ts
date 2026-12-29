import { afterEach, describe, expect, it, vi } from "vitest";
import { isMobileDevice } from "../src/utils/deviceDetection";

function mockNavigator(overrides: Partial<Navigator>) {
  vi.stubGlobal("navigator", { userAgent: "", maxTouchPoints: 0, platform: "", ...overrides });
}

function mockMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches }));
}

describe("isMobileDevice", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects a typical Android phone UA", () => {
    mockNavigator({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) ... Mobile Safari/537.36" });
    expect(isMobileDevice()).toBe(true);
  });

  it("detects a typical iPhone UA", () => {
    mockNavigator({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) ..." });
    expect(isMobileDevice()).toBe(true);
  });

  it("detects modern iPadOS (Mac-like UA + multi-touch)", () => {
    mockNavigator({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_6) ...",
      platform: "MacIntel",
      maxTouchPoints: 5,
    });
    expect(isMobileDevice()).toBe(true);
  });

  it("treats a touch laptop with a coarse pointer as mobile-ish", () => {
    mockNavigator({ userAgent: "Mozilla/5.0 (Windows NT 10.0)", maxTouchPoints: 1 });
    mockMatchMedia(true);
    expect(isMobileDevice()).toBe(true);
  });

  it("treats a plain desktop browser as the host device", () => {
    mockNavigator({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" });
    mockMatchMedia(false);
    expect(isMobileDevice()).toBe(false);
  });
});
