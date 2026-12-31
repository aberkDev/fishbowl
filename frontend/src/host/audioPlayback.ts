import { getSharedAudioContext } from "./audioContext";
import { useFishVoiceStore } from "./fishVoiceStore";
import { useMuteStore } from "./muteStore";

/**
 * Plays an audio URL (a synthesized fish line's object URL — see
 * fishVoiceSynth.ts), sampling its live volume into
 * fishVoiceStore.speakingAmplitude as it plays so SwimmingFish's mouth
 * can move with the real words.
 *
 * Resolves `true` if it played to completion, `false` if it failed to
 * load/play — the caller falls back to the browser's own speech
 * synthesis in that case.
 */

// A modest boost over the fish lines' recorded level, per feedback that
// the voices were a little quiet against the (now constant) music bed.
const VOICE_GAIN = 1.3;

let currentAudio: HTMLAudioElement | null = null;
let settleCurrent: ((played: boolean) => void) | null = null;

export async function playAudioUrl(url: string): Promise<boolean> {
  if (typeof Audio === "undefined") return false;

  const audio = new Audio(url);
  audio.volume = useMuteStore.getState().muted ? 0 : 1;
  const unsubscribeMute = useMuteStore.subscribe((state) => {
    audio.volume = state.muted ? 0 : 1;
  });
  currentAudio = audio;
  const ctx = getSharedAudioContext();

  let stopSampling = (): void => undefined;
  if (ctx) {
    try {
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      // audio.volume tops out at 1 (its natural level) — a real boost
      // needs an actual gain stage in the graph, placed after the
      // analyser so the amplitude sampling below still reflects the
      // voice's natural level, not the boosted one.
      const gainNode = ctx.createGain();
      gainNode.gain.value = VOICE_GAIN;
      source.connect(analyser);
      analyser.connect(gainNode);
      gainNode.connect(ctx.destination);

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
      unsubscribeMute();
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

/** Halts whatever clip is currently playing (e.g. FishHostDirector unmounting mid-line), settling its promise rather than leaving it hanging. */
export function stopAudioPlayback(): void {
  currentAudio?.pause();
  settleCurrent?.(false);
}
