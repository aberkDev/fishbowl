import { describe, expect, it } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useRoundPromptFeed } from "../src/hooks/useRoundPromptFeed";
import type { ServerToClientMessage } from "../../shared/contracts/wsMessages";

describe("useRoundPromptFeed", () => {
  it("builds up correct prompts, ignores skips, and merges in reaction counts by promptId", () => {
    const { result } = renderHook(() => useRoundPromptFeed(1));

    act(() => {
      result.current.handleMessage({
        type: "prompt-resolved",
        roomId: "room-1",
        turnId: "turn-1",
        promptId: "p1",
        outcome: "correct",
        text: "Elephant",
      });
      result.current.handleMessage({
        type: "prompt-resolved",
        roomId: "room-1",
        turnId: "turn-1",
        promptId: "p2",
        outcome: "skipped",
      });
      result.current.handleMessage({
        type: "prompt-resolved",
        roomId: "room-1",
        turnId: "turn-1",
        promptId: "p3",
        outcome: "correct",
        text: "Giraffe",
      });
    });

    expect(result.current.prompts.map((p) => p.text)).toEqual(["Elephant", "Giraffe"]);
    expect(result.current.prompts[0].reactionCounts).toEqual({ "😂": 0, "👍": 0, "👎": 0, "😍": 0, "😴": 0 });

    act(() => {
      result.current.handleMessage({
        type: "prompt-reaction-updated",
        roomId: "room-1",
        promptId: "p1",
        counts: { "😂": 2, "👍": 1, "👎": 0, "😍": 0, "😴": 0 },
      });
    });

    expect(result.current.prompts[0].reactionCounts).toEqual({ "😂": 2, "👍": 1, "👎": 0, "😍": 0, "😴": 0 });
    // The other prompt's own tally is untouched.
    expect(result.current.prompts[1].reactionCounts).toEqual({ "😂": 0, "👍": 0, "👎": 0, "😍": 0, "😴": 0 });
  });

  it("resets the whole list the moment currentRound changes", () => {
    const { result, rerender } = renderHook(({ round }) => useRoundPromptFeed(round), {
      initialProps: { round: 1 as 1 | 2 | 3 },
    });

    act(() => {
      result.current.handleMessage({
        type: "prompt-resolved",
        roomId: "room-1",
        turnId: "turn-1",
        promptId: "p1",
        outcome: "correct",
        text: "Elephant",
      } satisfies ServerToClientMessage);
    });
    expect(result.current.prompts).toHaveLength(1);

    rerender({ round: 2 });
    expect(result.current.prompts).toHaveLength(0);
  });

  it("ignores every other message type", () => {
    const { result } = renderHook(() => useRoundPromptFeed(1));

    act(() => {
      result.current.handleMessage({ type: "room-state", roomId: "room-1", state: {} as never });
      result.current.handleMessage({ type: "props-given", roomId: "room-1", playerId: "player-1" });
    });

    expect(result.current.prompts).toHaveLength(0);
  });
});
