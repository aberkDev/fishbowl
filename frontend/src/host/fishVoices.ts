import { playAudioUrl, stopAudioPlayback } from "./audioPlayback";

/**
 * Each fish's line is voiced from a real prerecorded clip (see
 * public/audio/fish-script/ and tools/generate-audio/ for how those are
 * made — genuinely realistic neural voices, not synthesized live during
 * the party) so each fish sounds like a distinct, natural voice. Only if
 * a clip is missing (e.g. a line was added/edited since the clips were
 * last generated) does this fall back to the browser's own Web Speech
 * API, which is the much more robotic voice — that fallback exists so a
 * new/edited line still gets spoken at all, not as the normal path.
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

/** Resolves once the line finishes (its recorded clip, or the speech-synthesis fallback) — lets a caller await one line at a time. */
export async function speakLine(fishIndex: number, lineId: string, text: string): Promise<void> {
  const played = await playAudioUrl(`/audio/fish-script/${lineId}.wav`);
  if (played) return;

  await speakViaBrowserSynthesis(fishIndex, text);
}

export function cancelSpeech(): void {
  stopAudioPlayback();
  window.speechSynthesis?.cancel();
}
