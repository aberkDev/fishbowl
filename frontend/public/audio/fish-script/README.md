# Fish voice clips

Real, prerecorded `.wav` clips, one per `ScriptLine.id` in `src/host/fishScript.ts` (e.g.
`intro-01.wav`). `src/host/fishVoices.ts` plays these at runtime; if a clip is missing it falls
back to the browser's own (much more robotic) speech synthesis, so a new/edited line still gets
spoken even before its clip exists.

## Generating / regenerating clips

Nothing in the shipped game does live text-to-speech — these files are generated once (and
regenerated whenever a line's text changes) by a small dev-only tool:

1. `npm run dev`
2. Open `http://localhost:5173/tools/generate-audio/index.html` in a real browser.
3. Click "Generate & download all clips". It synthesizes every line with a real neural voice per
   fish (via `@mintplex-labs/piper-tts-web`, running entirely in your browser) and downloads each
   as `<id>.wav`. Your browser will likely ask once whether to allow multiple downloads from the
   page — allow it.
4. Move the downloaded files from your Downloads folder into this folder, overwriting any clip
   whose line changed.

This folder is intentionally empty in source control until that's been run at least once.
