import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { playAudioUrl, stopAudioPlayback } from "../src/host/audioPlayback";
import { useFishVoiceStore } from "../src/host/fishVoiceStore";

/**
 * jsdom doesn't implement real media playback (play()/pause() just log a
 * "not implemented" warning and no media events ever fire), so this fakes
 * the Audio element itself rather than relying on jsdom's real one —
 * proving playAudioUrl's own resolve/fallback logic, not an actual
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
    // no-op — tests settle playback via stopAudioPlayback(), not a real pause event
  }

  fire(event: string): void {
    this.listeners[event]?.forEach((callback) => callback());
  }
}

describe("playAudioUrl / stopAudioPlayback", () => {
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

  it("resolves true and points at the given URL when it plays to completion", async () => {
    const promise = playAudioUrl("blob:fake-url-1");
    await Promise.resolve();

    const audio = FakeAudio.instances[0];
    expect(audio.src).toBe("blob:fake-url-1");
    audio.fire("ended");

    await expect(promise).resolves.toBe(true);
  });

  it("resolves false so the caller can fall back, when the clip fails to load", async () => {
    const promise = playAudioUrl("blob:fake-url-2");
    await Promise.resolve();

    FakeAudio.instances[0].fire("error");

    await expect(promise).resolves.toBe(false);
  });

  it("stopAudioPlayback settles an in-flight clip instead of hanging forever", async () => {
    const promise = playAudioUrl("blob:fake-url-3");
    await Promise.resolve();

    stopAudioPlayback();

    await expect(promise).resolves.toBe(false);
  });
});
