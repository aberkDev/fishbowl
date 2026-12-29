import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const predict = vi.fn();
vi.mock("@mintplex-labs/piper-tts-web", () => ({ predict }));

describe("synthesizeLineUrl", () => {
  const originalCreateObjectURL = globalThis.URL.createObjectURL;

  beforeEach(() => {
    predict.mockReset();
    vi.resetModules();
    globalThis.URL.createObjectURL = vi.fn((blob: Blob) => `blob:${String(blob)}`);
  });

  afterEach(() => {
    globalThis.URL.createObjectURL = originalCreateObjectURL;
  });

  it("synthesizes a line with a fish-specific voice and caches the result by lineId", async () => {
    predict.mockResolvedValue(new Blob(["wav-bytes"]));
    const { synthesizeLineUrl } = await import("../src/host/fishVoiceSynth");

    const url = await synthesizeLineUrl(1, "intro-01", "Hello there");
    expect(url).toMatch(/^blob:/);
    expect(predict).toHaveBeenCalledWith({ text: "Hello there", voiceId: "en_US-ryan-medium" });

    const again = await synthesizeLineUrl(1, "intro-01", "Hello there");
    expect(again).toBe(url);
    expect(predict).toHaveBeenCalledTimes(1); // cached, not re-synthesized
  });

  it("resolves null (so the caller falls back) when synthesis fails", async () => {
    predict.mockRejectedValue(new Error("model fetch failed"));
    const { synthesizeLineUrl } = await import("../src/host/fishVoiceSynth");

    const url = await synthesizeLineUrl(0, "intro-02", "Grab your phone");
    expect(url).toBeNull();
  });
});
