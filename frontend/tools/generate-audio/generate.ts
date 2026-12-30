import { predict } from "@mintplex-labs/piper-tts-web";
import { INTRO_SCRIPT, SARCASTIC_LINES, type ScriptLine } from "../../src/host/fishScript";

/**
 * Dev-only content tool, not part of the shipped app (see index.html in
 * this folder — it's a standalone Vite page nobody links to from the
 * real game). Synthesizes every fish script line with a real neural
 * voice per fish, right here in a real browser via
 * @mintplex-labs/piper-tts-web (ONNX Runtime Web/WASM), and downloads
 * each as a .wav — move those into public/audio/fish-script/ afterward.
 * The actual game at runtime only ever plays those static files (see
 * host/fishVoices.ts); nothing in the shipped app does live synthesis.
 */
const VOICE_IDS = ["en_US-amy-medium", "en_US-ryan-medium", "en_GB-alan-medium"] as const;

const allLines: ScriptLine[] = [...INTRO_SCRIPT, ...SARCASTIC_LINES];

function log(message: string): void {
  const el = document.getElementById("log");
  if (el) el.textContent += `${message}\n`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function generateAll(): Promise<void> {
  const button = document.getElementById("generate") as HTMLButtonElement | null;
  if (button) button.disabled = true;

  for (const line of allLines) {
    log(`Synthesizing ${line.id}…`);
    try {
      const voiceId = VOICE_IDS[line.fishIndex % VOICE_IDS.length];
      const wav = await predict({ text: line.text, voiceId });
      downloadBlob(wav, `${line.id}.wav`);
      log(`  -> downloaded ${line.id}.wav`);
      // A short pause between downloads — most browsers prompt once to
      // allow multiple automatic downloads from a page; firing them this
      // fast risks some landing before that prompt is answered.
      await new Promise((resolve) => setTimeout(resolve, 400));
    } catch (err) {
      log(`  !! failed: ${String(err)}`);
    }
  }

  log("\nDone. Move the downloaded .wav files into frontend/public/audio/fish-script/.");
  if (button) button.disabled = false;
}

document.getElementById("generate")?.addEventListener("click", () => {
  generateAll().catch((err) => log(`Fatal: ${String(err)}`));
});
