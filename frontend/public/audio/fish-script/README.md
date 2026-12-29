# Fish host voice clips

One `.wav` file per `id` in `src/host/fishScript.ts` (e.g. `intro-01.wav`), generated with
`npm run generate:fish-audio` — see that script's header comment for one-time setup
(piper + 3 voice models, downloaded separately; not checked into this repo).

A line with no matching clip here still gets spoken — `src/host/fishVoices.ts` falls back to
the browser's own (more robotic) speech synthesis — so the game still works end to end before
this folder is populated, or right after a line's text changes and before it's regenerated.
