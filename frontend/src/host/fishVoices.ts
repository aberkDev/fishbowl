import { playAudioUrl, stopAudioPlayback } from "./audioPlayback";
import { synthesizeLineUrl } from "./fishVoiceSynth";

/**
 * Each fish's line is voiced with real neural text-to-speech, synthesized
 * on the fly in the browser (see fishVoiceSynth.ts) for a genuinely
 * distinct, natural-sounding voice per fish. The browser's own Web
 * Speech API is kept only as a last-resort fallback — no third-party
 * service, no API key, nothing to stand up server-side — for whenever
 * synthesis itself isn't available (offline on first use, no
 * WASM/OPFS support, etc.).
 */

const FALLBACK_VOICE_PROFILES = [
  { pitch: 1.15, rate: 1.0 }, // fish 0 — blue
  { pitch: 0.82, rate: 0.95 }, // fish 1 — purple
  { pitch: 1.35, rate: 1.08 }, // fish 2 — orange
];

let cachedVoicesPromise: Promise<SpeechSynthesisVoice[]> | null = null;

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (cachedVoicesPromise) return cachedVoicesPromise;

  cachedVoicesPromise = new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth) {
      resolve([]);
      return;
    }
    const existing = synth.getVoices();
    if (existing.length > 0) {
      resolve(existing);
      return;
    }
    // Most browsers load the voice list asynchronously; some never fire
    // this event at all, so there's a fallback timeout either way.
    synth.addEventListener("voiceschanged", () => resolve(synth.getVoices()), { once: true });
    setTimeout(() => resolve(synth.getVoices()), 1000);
  });

  return cachedVoicesPromise;
}

async function speakViaBrowserSynthesis(fishIndex: number, text: string): Promise<void> {
  const synth = window.speechSynthesis;
  if (!synth) return;

  const voices = await loadVoices();
  const profile = FALLBACK_VOICE_PROFILES[fishIndex % FALLBACK_VOICE_PROFILES.length];

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.pitch = profile.pitch;
  utterance.rate = profile.rate;
  if (voices.length > 0) {
    utterance.voice = voices[fishIndex % voices.length];
  }

  await new Promise<void>((resolve) => {
    utterance.onend = () => resolve();
    utterance.onerror = () => resolve();
    synth.speak(utterance);
  });
}

/** Resolves once the line finishes (synthesized neural voice, or the speech-synthesis fallback) — lets a caller await one line at a time. */
export async function speakLine(fishIndex: number, lineId: string, text: string): Promise<void> {
  const url = await synthesizeLineUrl(fishIndex, lineId, text);
  if (url) {
    const played = await playAudioUrl(url);
    if (played) return;
  }

  await speakViaBrowserSynthesis(fishIndex, text);
}

export function cancelSpeech(): void {
  stopAudioPlayback();
  window.speechSynthesis?.cancel();
}
