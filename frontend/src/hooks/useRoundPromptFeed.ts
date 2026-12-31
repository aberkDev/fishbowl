import { useEffect, useRef, useState } from "react";
import {
  PROMPT_REACTIONS,
  type PromptReactionCounts,
  type RoundOrdinal,
  type ServerToClientMessage,
} from "../../../shared/contracts/wsMessages";

export interface RoundPromptEntry {
  promptId: string;
  text: string;
  reactionCounts: PromptReactionCounts;
}

function emptyReactionCounts(): PromptReactionCounts {
  return Object.fromEntries(PROMPT_REACTIONS.map((reaction) => [reaction, 0])) as PromptReactionCounts;
}

/**
 * The prompts accepted so far *this round*, kept in sync two ways: seeded
 * from RoomStateProjection.acceptedPromptsThisRound (durable, computed
 * fresh on the backend) every time `currentRound` changes — including
 * the null-to-real-round transition a fresh connection sees on its very
 * first snapshot — and then merged live against "prompt-resolved"/
 * "prompt-reaction-updated" broadcasts the same way it always has. This
 * is what makes a mid-round refresh (or a reconnect after a dropped
 * socket) recover the list instead of starting from nothing — see
 * wsMessages.md, which used to document this as a known gap.
 *
 * Shared by HostView (the TV, display-only) and PlayView (phones, where
 * reactions actually get sent) so both screens agree on exactly the
 * same list.
 */
export function useRoundPromptFeed(
  currentRound: RoundOrdinal | null,
  seedPrompts: RoundPromptEntry[] = [],
): {
  prompts: RoundPromptEntry[];
  handleMessage: (message: ServerToClientMessage) => void;
} {
  const [prompts, setPrompts] = useState<RoundPromptEntry[]>([]);
  // Read inside the effect below without making it re-fire on every
  // room-state broadcast — only an actual `currentRound` change (room
  // state first arriving, or play moving to the next round) should
  // reseed the list; in between, locally-accumulated live updates (e.g.
  // a reaction that hasn't made it into the next room-state yet) must
  // survive untouched.
  const seedRef = useRef(seedPrompts);
  seedRef.current = seedPrompts;

  useEffect(() => {
    setPrompts(seedRef.current);
  }, [currentRound]);

  function handleMessage(message: ServerToClientMessage): void {
    if (message.type === "prompt-resolved" && message.outcome === "correct" && message.text != null) {
      const text = message.text;
      setPrompts((prev) => [...prev, { promptId: message.promptId, text, reactionCounts: emptyReactionCounts() }]);
    } else if (message.type === "prompt-reaction-updated") {
      setPrompts((prev) =>
        prev.map((entry) => (entry.promptId === message.promptId ? { ...entry, reactionCounts: message.counts } : entry)),
      );
    }
  }

  return { prompts, handleMessage };
}
