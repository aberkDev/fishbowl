import { useEffect } from "react";
import { useFishVoiceStore } from "./fishVoiceStore";
import { INTRO_SCRIPT, SARCASTIC_LINES } from "./fishScript";
import { cancelSpeech, speakLine } from "./fishVoices";

const IDLE_MIN_MS = 30_000;
const IDLE_MAX_MS = 90_000;
const BEAT_BETWEEN_LINES_MS = 600;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Drives the fish "hosting" the game once the lobby is open: recites the
 * welcome/instructions script line by line (see fishScript.ts), each line
 * attributed to one of the 3 fish, then — once that's done — has a
 * random fish deliver a random sarcastic one-liner every so often. Purely
 * a side-effect component (renders nothing); SwimmingFish reacts to the
 * speakingFishIndex it writes to useFishVoiceStore by turning to face the
 * camera and animating its mouth while that index is set.
 */
export function FishHostDirector(): null {
  const setSpeaking = useFishVoiceStore((s) => s.setSpeaking);

  useEffect(() => {
    let stopped = false;

    async function run(): Promise<void> {
      for (const line of INTRO_SCRIPT) {
        if (stopped) return;
        setSpeaking(line.fishIndex);
        await speakLine(line.fishIndex, line.id, line.text);
        setSpeaking(null);
        if (stopped) return;
        await wait(BEAT_BETWEEN_LINES_MS);
      }

      while (!stopped) {
        const delay = IDLE_MIN_MS + Math.random() * (IDLE_MAX_MS - IDLE_MIN_MS);
        await wait(delay);
        if (stopped) return;
        // No-op until sarcastic lines are actually provided — see
        // fishScript.ts's comment on why this list starts empty.
        if (SARCASTIC_LINES.length === 0) continue;

        const line = SARCASTIC_LINES[Math.floor(Math.random() * SARCASTIC_LINES.length)];
        setSpeaking(line.fishIndex);
        await speakLine(line.fishIndex, line.id, line.text);
        setSpeaking(null);
      }
    }

    run();

    return () => {
      stopped = true;
      cancelSpeech();
      setSpeaking(null);
    };
  }, [setSpeaking]);

  return null;
}
