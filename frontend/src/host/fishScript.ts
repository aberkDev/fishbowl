export interface ScriptLine {
  /** Which of the 3 swimming fish delivers this line (0 = blue, 1 = purple, 2 = orange). */
  fishIndex: 0 | 1 | 2;
  text: string;
}

/**
 * The fish hosts' welcome/instructions script, recited once in order when
 * the lobby opens. This is a first-draft script, not final copy — it's
 * meant to be edited freely (and split/reworded) once you've heard it
 * read aloud.
 */
export const INTRO_SCRIPT: ScriptLine[] = [
  { fishIndex: 0, text: "Well hello there! Welcome to Fishbowl." },
  { fishIndex: 1, text: "Grab your phone, and join the game using the code on the screen." },
  { fishIndex: 2, text: "Then pick a name, and pick a team — Team 1 or Team 2, your call." },
  { fishIndex: 0, text: "Once everyone's in, each player writes down three clues: people, places, things, whatever you like." },
  { fishIndex: 1, text: "All those clues go into one big bowl — well, not THIS bowl, but you get the idea." },
  { fishIndex: 2, text: "Then it's three rounds. Round one, you describe the clue, but you can't say the words on it." },
  { fishIndex: 0, text: "Round two, same clues, but now you're acting them out — no talking." },
  { fishIndex: 1, text: "Round three, just one single word to get your team to guess it." },
  { fishIndex: 2, text: "Whichever team gets through the most clues wins bragging rights for the whole night." },
  { fishIndex: 0, text: "We'll let you know when we're ready to start. Good luck out there!" },
];

/**
 * Sarcastic one-liners the fish deliver every so often once the intro
 * script is done, each poking fun at the host's own family. Intentionally
 * empty for now — the actual lines are being provided separately. The
 * idle-chatter timer in FishHostDirector simply does nothing while this
 * is empty, so there's no placeholder text accidentally shipped here.
 */
export const SARCASTIC_LINES: ScriptLine[] = [];
