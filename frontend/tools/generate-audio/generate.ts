import { TtsSession, WASM_BASE } from "@mintplex-labs/piper-tts-web";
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
 *
 * The package's own default onnxWasm base (ONNX_BASE, cdnjs) points at
 * onnxruntime-web 1.18.0 files that no longer exist there — so this
 * points it at the onnxruntime-web already in this project's own
 * node_modules instead (served directly by the Vite dev server), which
 * also means this doesn't depend on that CDN at all.
 */
const WASM_PATHS = {
  onnxWasm: "/node_modules/onnxruntime-web/dist/",
  piperData: `${WASM_BASE}.data`,
  piperWasm: `${WASM_BASE}.wasm`,
};

// fishIndex 2 was "en_GB-alan-medium" — too rough per feedback; swapped for
// a warmer-sounding voice, then to Bryce per a later request. fishIndex 0
// was "en_US-amy-medium", swapped to hfc_female per request.
const VOICE_IDS = ["en_US-hfc_female-medium", "en_US-ryan-medium", "en_US-bryce-medium"] as const;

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

// TtsSession is a singleton (see its own `_instance` static) that only
// actually (re-)loads a model on a fresh instance — swapping its
// `voiceId` on an already-initialized instance does NOT reload the
// model, it would just silently keep using whichever voice loaded
// first. Keeping one real session per voice, and pointing `_instance`
// at the right one before each predict(), works around that so every
// fish genuinely gets its own voice.
const sessionsByVoiceId = new Map<string, TtsSession>();

async function getSessionFor(voiceId: (typeof VOICE_IDS)[number]): Promise<TtsSession> {
  const cached = sessionsByVoiceId.get(voiceId);
  if (cached) {
    TtsSession._instance = cached;
    return cached;
  }
  TtsSession._instance = null;
  const session = await TtsSession.create({ voiceId, wasmPaths: WASM_PATHS, logger: log });
  sessionsByVoiceId.set(voiceId, session);
  return session;
}

async function generateAll(): Promise<void> {
  const button = document.getElementById("generate") as HTMLButtonElement | null;
  if (button) button.disabled = true;

  for (const line of allLines) {
    log(`Synthesizing ${line.id}…`);
    try {
      const voiceId = VOICE_IDS[line.fishIndex % VOICE_IDS.length];
      const session = await getSessionFor(voiceId);
      const wav = await session.predict(line.text);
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
