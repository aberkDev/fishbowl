#!/usr/bin/env node
/**
 * Regenerates every fish host line's prerecorded audio clip (see
 * src/host/fishVoicePlayback.ts) from src/host/fishScript.ts, using a
 * local neural TTS engine — piper (https://github.com/rhasspy/piper) —
 * so each fish gets an actual distinct-sounding voice instead of the
 * browser's built-in robotic one. Nothing here calls out to a cloud
 * service: piper runs fully offline once its binary and voice models are
 * on disk.
 *
 * One-time setup (not checked into this repo — piper's binary and voice
 * models are large, and this is dev tooling, not a runtime dependency):
 *   1. Download piper for your OS from
 *      https://github.com/rhasspy/piper/releases (this project's audio
 *      was generated with piper_windows_amd64.zip, release 2023.11.14-2).
 *   2. Download 3 distinct-sounding voice models from
 *      https://huggingface.co/rhasspy/piper-voices (each voice needs both
 *      its .onnx and .onnx.json). This project used:
 *        fish 0 (blue):   en/en_US/amy/medium/en_US-amy-medium
 *        fish 1 (purple): en/en_US/ryan/medium/en_US-ryan-medium
 *        fish 2 (orange): en/en_GB/alan/medium/en_GB-alan-medium
 *   3. Run from frontend/:
 *        PIPER_EXE=/path/to/piper.exe \
 *        PIPER_VOICE_0=/path/to/amy.onnx \
 *        PIPER_VOICE_1=/path/to/ryan.onnx \
 *        PIPER_VOICE_2=/path/to/alan.onnx \
 *        npm run generate:fish-audio
 *
 * Run this again any time fishScript.ts's text changes (or a new
 * SARCASTIC_LINES entry is added) to keep the clips in sync — a line
 * without a matching clip still works, it just falls back to the
 * browser's own (more robotic) speech synthesis until regenerated.
 */
import { readFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function extractScriptLines() {
  const source = readFileSync(path.join(__dirname, "../src/host/fishScript.ts"), "utf8");
  const lineRegex = /\{\s*id:\s*"([^"]+)"\s*,\s*fishIndex:\s*(\d)\s*,\s*text:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*\}/g;
  const lines = [];
  let match;
  while ((match = lineRegex.exec(source))) {
    lines.push({ id: match[1], fishIndex: Number(match[2]), text: match[3].replace(/\\"/g, '"') });
  }
  return lines;
}

function main() {
  const PIPER_EXE = process.env.PIPER_EXE;
  const voiceByFish = [process.env.PIPER_VOICE_0, process.env.PIPER_VOICE_1, process.env.PIPER_VOICE_2];

  if (!PIPER_EXE || voiceByFish.some((v) => !v)) {
    console.error(
      "Set PIPER_EXE and PIPER_VOICE_0/PIPER_VOICE_1/PIPER_VOICE_2 (paths to piper.exe and 3 .onnx voice " +
        "models) before running this. See the comment at the top of this file for where to get them.",
    );
    process.exit(1);
  }

  const lines = extractScriptLines();
  if (lines.length === 0) {
    console.error("No script lines found in fishScript.ts — nothing to generate.");
    process.exit(1);
  }

  const outDir = path.join(__dirname, "../public/audio/fish-script");
  mkdirSync(outDir, { recursive: true });

  for (const line of lines) {
    const voice = voiceByFish[line.fishIndex];
    const outFile = path.join(outDir, `${line.id}.wav`);
    console.log(`Generating ${line.id} (fish ${line.fishIndex}) -> ${outFile}`);
    execFileSync(PIPER_EXE, ["--model", voice, "--output_file", outFile], { input: line.text });
  }

  console.log(`Done: ${lines.length} clip(s) written to ${outDir}`);
}

main();
