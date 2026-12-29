import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { playRecordedLine, stopRecordedPlayback } from "../src/host/fishVoicePlayback";
import { useFishVoiceStore } from "../src/host/fishVoiceStore";

/**
 * jsdom doesn't implement real media playback (play()/pause() just log a
 * "not implemented" warning and no media events ever fire), so this fakes
 * the Audio element itself rather than relying on jsdom's real one —
 * proving playRecordedLine's own resolve/fallback logic, not an actual
 * browser's audio pipeline (that only a real browser, or the Playwright
 * full-integration tier, can prove).
 */
class FakeAudio {
  src: string;
  private listeners: Record<string, Array<() => void>> = {};
  static instances: FakeAudio[] = [];

  constructor(src: string) {
    this.src = src;
    FakeAudio.instances.push(this);
  }

  addEventListener(event: string, callback: () => void): void {
    (this.listeners[event] ??= []).push(callback);
  }

  play(): Promise<void> {
    return Promise.resolve();
  }

  pause(): void {
    // no-op — tests settle playback via stopRecordedPlayback(), not a real pause event
  }

  fire(event: string): void {
    this.listeners[event]?.forEach((callback) => callback());
  }
}

describe("playRecordedLine / stopRecordedPlayback", () => {
  const OriginalAudio = globalThis.Audio;

  beforeEach(() => {
    FakeAudio.instances = [];
    // @ts-expect-error -- swapping in a test double for the real constructor
    globalThis.Audio = FakeAudio;
  });

  afterEach(() => {
    globalThis.Audio = OriginalAudio;
    useFishVoiceStore.setState({ speakingFishIndex: null, speakingAmplitude: 0 });
  });

  it("resolves true and points at the line's own clip when it plays to completion", async () => {
    const promise = playRecordedLine("intro-01");
    await Promise.resolve();

    const audio = FakeAudio.instances[0];
    expect(audio.src).toContain("/audio/fish-script/intro-01.wav");
    audio.fire("ended");

    await expect(promise).resolves.toBe(true);
  });

  it("resolves false so the caller can fall back, when the clip fails to load", async () => {
    const promise = playRecordedLine("not-yet-recorded");
    await Promise.resolve();

    FakeAudio.instances[0].fire("error");

    await expect(promise).resolves.toBe(false);
  });

  it("stopRecordedPlayback settles an in-flight clip instead of hanging forever", async () => {
    const promise = playRecordedLine("intro-02");
    await Promise.resolve();

    stopRecordedPlayback();

    await expect(promise).resolves.toBe(false);
  });
});
