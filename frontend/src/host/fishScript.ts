export interface ScriptLine {
  /** Stable key for this line's prerecorded audio clip — see host/fishVoicePlayback.ts and scripts/generate-fish-audio.mjs. Editing a line's text without changing its id means re-running the generator to pick up the change. */
  id: string;
  /** Which of the 3 swimming fish delivers this line (0 = blue, 1 = purple, 2 = orange). */
  fishIndex: 0 | 1 | 2;
  text: string;
}

/**
 * The fish hosts' welcome/instructions script, recited once in order when
 * the lobby opens. This is a first-draft script, not final copy — it's
 * meant to be edited freely (and split/reworded) once you've heard it
 * read aloud. Each line is voiced from a prerecorded clip (see
 * fishVoicePlayback.ts); editing text here needs scripts/generate-fish-audio.mjs
 * re-run to regenerate that line's clip, or it'll fall back to the
 * browser's (more robotic) built-in voice until it is.
 */
export const INTRO_SCRIPT: ScriptLine[] = [
  { id: "intro-01", fishIndex: 0, text: "Well hello there! Welcome to Fishbowl." },
  { id: "intro-02", fishIndex: 1, text: "Grab your phone, and join the game using the code on the screen." },
  { id: "intro-03", fishIndex: 2, text: "Then pick a name, and pick a team — Team 1 or Team 2, your call." },
  {
    id: "intro-04",
    fishIndex: 0,
    text: "Once everyone's in, each player writes down three clues: people, places, things, whatever you like.",
  },
  {
    id: "intro-05",
    fishIndex: 1,
    text: "All those clues go into one big bowl — well, not THIS bowl, but you get the idea.",
  },
  {
    id: "intro-06",
    fishIndex: 2,
    text: "Then it's three rounds. Round one, you describe the clue, but you can't say the words on it.",
  },
  { id: "intro-07", fishIndex: 0, text: "Round two, same clues, but now you're acting them out — no talking." },
  { id: "intro-08", fishIndex: 1, text: "Round three, just one single word to get your team to guess it." },
  {
    id: "intro-09",
    fishIndex: 2,
    text: "Whichever team gets through the most clues wins bragging rights for the whole night.",
  },
  { id: "intro-10", fishIndex: 0, text: "We'll let you know when we're ready to start. Good luck out there!" },
];

/**
 * Sarcastic one-liners the fish deliver every so often once the intro
 * script is done, each poking fun at the host's own family. Intentionally
 * empty for now — the actual lines are being provided separately. The
 * idle-chatter timer in FishHostDirector simply does nothing while this
 * is empty, so there's no placeholder text accidentally shipped here. Give
 * each new line its own "sarcastic-NN" id when they're added, and re-run
 * scripts/generate-fish-audio.mjs.
 */
export const SARCASTIC_LINES: ScriptLine[] = [];
