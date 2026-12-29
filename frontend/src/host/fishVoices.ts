/**
 * Text-to-speech via the browser's own Web Speech API — no third-party
 * service, no API key, nothing to stand up server-side. Each fish gets a
 * distinct-sounding voice: a different installed system voice when more
 * than one is available, and always a different pitch/rate combination
 * (the thing that actually tells them apart when the browser/OS only has
 * one voice installed, which is common in minimal environments).
 */

const FISH_VOICE_PROFILES = [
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

/** Resolves once the utterance finishes (or errors) — lets a caller await one line at a time. */
export async function speakLine(fishIndex: number, text: string): Promise<void> {
  const synth = window.speechSynthesis;
  if (!synth) return;

  const voices = await loadVoices();
  const profile = FISH_VOICE_PROFILES[fishIndex % FISH_VOICE_PROFILES.length];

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

export function cancelSpeech(): void {
  window.speechSynthesis?.cancel();
}
