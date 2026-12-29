import { predict, type VoiceId } from "@mintplex-labs/piper-tts-web";

/**
 * Real neural text-to-speech, synthesized on the fly in the browser via
 * ONNX Runtime (WASM) and piper's own open models — not the browser's
 * built-in, much more robotic SpeechSynthesis voice. Nothing to run
 * locally on this machine to generate it ahead of time: the ONNX runtime
 * and the voice model itself are fetched from public CDNs
 * (onnxruntime-web from cdnjs/jsdelivr, the voice model from a Hugging
 * Face mirror) the first time each voice is used, then cached by the
 * browser (Origin Private File System) so every line after that
 * synthesizes offline.
 *
 * Each fish gets its own distinct piper voice model (not just a
 * pitch/rate tweak on one model, like the old SpeechSynthesis fallback
 * below still does) so they sound like 3 different people, not the same
 * voice 3 ways.
 */
const FISH_VOICE_IDS: VoiceId[] = ["en_US-amy-medium", "en_US-ryan-medium", "en_GB-alan-medium"];

// Keyed by lineId (not text) — repeated lines (the sarcastic one-liners
// recur all night) only pay the synthesis cost once per session.
const synthesizedUrlCache = new Map<string, string>();

/** Resolves a blob URL ready to play, or null if synthesis isn't available (offline, WASM/OPFS unsupported, model fetch failed, etc.) — the caller falls back to the browser's own speech synthesis in that case. */
export async function synthesizeLineUrl(fishIndex: number, lineId: string, text: string): Promise<string | null> {
  const cached = synthesizedUrlCache.get(lineId);
  if (cached) return cached;

  try {
    const voiceId = FISH_VOICE_IDS[fishIndex % FISH_VOICE_IDS.length];
    const wav = await predict({ text, voiceId });
    const url = URL.createObjectURL(wav);
    synthesizedUrlCache.set(lineId, url);
    return url;
  } catch {
    return null;
  }
}
