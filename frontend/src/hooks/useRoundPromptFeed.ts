import { useEffect, useState } from "react";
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
 * The prompts accepted so far *this round* — plain state built live from
 * "prompt-resolved" broadcasts (never from RoomStateProjection, which
 * only ever carries the cumulative score), plus whatever reaction
 * counts have rolled in for each via "prompt-reaction-updated". Reset
 * the moment `currentRound` changes, so this always reflects only the
 * round that's live right now.
 *
 * Shared by HostView (the TV, display-only) and PlayView (phones, where
 * reactions actually get sent) so both screens agree on exactly the
 * same list — see wsMessages.md for the accepted "a reconnect loses
 * this" gap, same one the host's turn-scoped version of this had before
 * it became round-scoped.
 */
export function useRoundPromptFeed(currentRound: RoundOrdinal | null): {
  prompts: RoundPromptEntry[];
  handleMessage: (message: ServerToClientMessage) => void;
} {
  const [prompts, setPrompts] = useState<RoundPromptEntry[]>([]);

  useEffect(() => {
    setPrompts([]);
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
