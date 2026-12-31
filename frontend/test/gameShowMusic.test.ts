import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { startGameShowMusic, stopGameShowMusic } from "../src/host/gameShowMusic";
import { useFishVoiceStore } from "../src/host/fishVoiceStore";
import { useMuteStore } from "../src/host/muteStore";

/**
 * jsdom doesn't implement real media playback (play()/pause() just log a
 * "not implemented" warning and no media events ever fire), so this fakes
 * the Audio element itself — same approach as audioPlayback.test.ts — to
 * prove the actual alternating-tracks/ducking/stop logic, not a real
 * browser's audio pipeline (that's the Playwright full-integration
 * tier's job).
 */
class FakeAudio {
  src: string;
  volume = 1;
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
    // no-op — nothing here relies on a real pause event
  }

  fire(event: string): void {
    this.listeners[event]?.forEach((callback) => callback());
  }
}

describe("gameShowMusic", () => {
  const OriginalAudio = globalThis.Audio;

  beforeEach(() => {
    FakeAudio.instances = [];
    // @ts-expect-error -- swapping in a test double for the real constructor
    globalThis.Audio = FakeAudio;
  });

  afterEach(() => {
    stopGameShowMusic();
    globalThis.Audio = OriginalAudio;
    useFishVoiceStore.setState({ speakingFishIndex: null, speakingAmplitude: 0 });
    useMuteStore.setState({ muted: false });
  });

  it("starts on the first track, and a no-op second start doesn't open a second one", () => {
    startGameShowMusic();
    expect(FakeAudio.instances).toHaveLength(1);
    expect(FakeAudio.instances[0].src).toContain("spin-that-wheel.mp3");

    startGameShowMusic(); // already "playing" — no-op
    expect(FakeAudio.instances).toHaveLength(1);
  });

  it("alternates to the other track when the current one ends, and back again — forever", () => {
    startGameShowMusic();
    FakeAudio.instances[0].fire("ended");

    expect(FakeAudio.instances).toHaveLength(2);
    expect(FakeAudio.instances[1].src).toContain("game-show-airstream.mp3");

    FakeAudio.instances[1].fire("ended");
    expect(FakeAudio.instances).toHaveLength(3);
    expect(FakeAudio.instances[2].src).toContain("spin-that-wheel.mp3");
  });

  it("stays at the same quiet level whether or not a fish is speaking — no more duck/restore", () => {
    startGameShowMusic();
    const steadyVolume = FakeAudio.instances[0].volume;
    expect(steadyVolume).toBeGreaterThan(0);

    useFishVoiceStore.getState().setSpeaking(0);
    expect(FakeAudio.instances[0].volume).toBe(steadyVolume);

    useFishVoiceStore.getState().setSpeaking(null);
    expect(FakeAudio.instances[0].volume).toBe(steadyVolume);
  });

  it("silences the music when muted, and restores it on unmute", () => {
    startGameShowMusic();
    const steadyVolume = FakeAudio.instances[0].volume;
    expect(steadyVolume).toBeGreaterThan(0);

    useMuteStore.getState().toggleMuted();
    expect(FakeAudio.instances[0].volume).toBe(0);

    useMuteStore.getState().toggleMuted();
    expect(FakeAudio.instances[0].volume).toBe(steadyVolume);
  });

  it("stopping ends the alternation — a late 'ended' event on the stopped track starts nothing new", () => {
    startGameShowMusic();
    const firstTrack = FakeAudio.instances[0];

    stopGameShowMusic();
    firstTrack.fire("ended");

    expect(FakeAudio.instances).toHaveLength(1); // no second track was started
  });

  it("starting, stopping, and starting again without a usable Audio constructor doesn't throw", () => {
    // @ts-expect-error -- simulating an environment with no Audio global at all
    globalThis.Audio = undefined;
    expect(() => startGameShowMusic()).not.toThrow();
    expect(() => startGameShowMusic()).not.toThrow(); // calling again while "playing" is a no-op
    expect(() => stopGameShowMusic()).not.toThrow();
    expect(() => stopGameShowMusic()).not.toThrow(); // calling again while stopped is a no-op
  });
});
