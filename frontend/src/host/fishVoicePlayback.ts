import { useFishVoiceStore } from "./fishVoiceStore";

/**
 * Plays a fish's prerecorded line (see scripts/generate-fish-audio.mjs —
 * generated with a local neural TTS, piper, so each fish sounds like an
 * actual distinct voice rather than the browser's built-in robotic one),
 * sampling its live volume into fishVoiceStore.speakingAmplitude as it
 * plays so SwimmingFish's mouth can move with the real words.
 *
 * Resolves `true` if a recorded clip played to completion, `false` if one
 * doesn't exist yet (e.g. a line was added/edited since the audio was
 * last generated) or failed to load — the caller falls back to the
 * browser's own speech synthesis in that case, so new/edited lines still
 * get spoken even before their clip exists.
 */

let sharedAudioContext: AudioContext | null = null;
let currentAudio: HTMLAudioElement | null = null;
let settleCurrent: ((played: boolean) => void) | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioContext) sharedAudioContext = new Ctor();
  return sharedAudioContext;
}

export async function playRecordedLine(lineId: string): Promise<boolean> {
  if (typeof Audio === "undefined") return false;

  const audio = new Audio(`/audio/fish-script/${lineId}.wav`);
  currentAudio = audio;
  const ctx = getAudioContext();

  let stopSampling = (): void => undefined;
  if (ctx) {
    try {
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyser.connect(ctx.destination);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const setSpeakingAmplitude = useFishVoiceStore.getState().setSpeakingAmplitude;
      let raf = 0;
      const sample = (): void => {
        analyser.getByteTimeDomainData(data);
        let sumSquares = 0;
        for (const value of data) {
          const centered = (value - 128) / 128;
          sumSquares += centered * centered;
        }
        const rms = Math.sqrt(sumSquares / data.length);
        setSpeakingAmplitude(Math.min(1, rms * 4));
        raf = requestAnimationFrame(sample);
      };
      raf = requestAnimationFrame(sample);
      stopSampling = () => {
        cancelAnimationFrame(raf);
        setSpeakingAmplitude(0);
      };
    } catch {
      // Hooking up the analyser is best-effort — playback itself still
      // works without it, just without amplitude-driven mouth movement.
    }
  }

  return new Promise<boolean>((resolve) => {
    const settle = (played: boolean): void => {
      stopSampling();
      if (currentAudio === audio) currentAudio = null;
      if (settleCurrent === settle) settleCurrent = null;
      resolve(played);
    };
    settleCurrent = settle;

    audio.addEventListener("ended", () => settle(true));
    audio.addEventListener("error", () => settle(false));

    try {
      // play() returns a real Promise in every actual browser; guarded
      // defensively since some test/stub DOM implementations (jsdom) hand
      // back undefined instead of rejecting.
      const playResult = audio.play() as unknown;
      if (playResult && typeof (playResult as Promise<void>).catch === "function") {
        (playResult as Promise<void>).catch(() => settle(false));
      }
    } catch {
      settle(false);
    }
  });
}

/** Halts whatever recorded clip is currently playing (e.g. FishHostDirector unmounting mid-line), settling its promise rather than leaving it hanging. */
export function stopRecordedPlayback(): void {
  currentAudio?.pause();
  settleCurrent?.(false);
}
