import { playAudioUrl, stopAudioPlayback } from "./audioPlayback";

/**
 * Each fish's line is voiced from a real prerecorded clip (see
 * public/audio/fish-script/ and tools/generate-audio/ for how those are
 * made — genuinely realistic neural voices via Piper, not synthesized
 * live during the party) so each fish sounds like a distinct, natural
 * voice.
 *
 * There's deliberately no live browser Web Speech API fallback: that
 * voice is the generic, robotic one the prerecorded clips exist to
 * avoid, so a missing clip (e.g. a line was added/edited since the
 * clips were last generated) just means that line goes unspoken rather
 * than falling back to it.
 */

/** Resolves once the line finishes playing its recorded clip, or immediately if that clip doesn't exist — lets a caller await one line at a time either way. */
export async function speakLine(_fishIndex: number, lineId: string, text: string): Promise<void> {
  void text; // only used for the (removed) live-synthesis fallback; kept so callers don't need to change
  await playAudioUrl(`/audio/fish-script/${lineId}.wav`);
}

export function cancelSpeech(): void {
  stopAudioPlayback();
}
