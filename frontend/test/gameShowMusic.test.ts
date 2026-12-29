import { describe, expect, it } from "vitest";
import { startGameShowMusic, stopGameShowMusic } from "../src/host/gameShowMusic";

/**
 * jsdom doesn't implement AudioContext at all, so this can't prove the
 * actual generated audio sounds right (only a real browser, or a human
 * listening, can) — it proves the module degrades safely rather than
 * throwing when that API isn't available, which matters since this runs
 * unconditionally from HostView's Start button.
 */
describe("gameShowMusic", () => {
  it("starting and stopping without a usable AudioContext doesn't throw", () => {
    expect(() => startGameShowMusic()).not.toThrow();
    expect(() => startGameShowMusic()).not.toThrow(); // calling again while "playing" is a no-op
    expect(() => stopGameShowMusic()).not.toThrow();
    expect(() => stopGameShowMusic()).not.toThrow(); // calling again while stopped is a no-op
  });
});
