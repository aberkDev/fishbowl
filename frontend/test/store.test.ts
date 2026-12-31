import { beforeEach, describe, expect, it } from "vitest";
import { useFishbowlStore } from "../src/state/store";
import type { RoomStateProjection } from "../../shared/contracts/wsMessages";

function roomState(overrides: Partial<RoomStateProjection> = {}): RoomStateProjection {
  return {
    roomId: "room-1",
    joinCode: "ABCD",
    status: "lobby",
    players: [],
    currentRound: null,
    scores: { "team-1": 0, "team-2": 0 },
    activeTurn: null,
    teamNextIndex: { "team-1": 0, "team-2": 0 },
    ...overrides,
  };
}

describe("useFishbowlStore.applyRoomState", () => {
  beforeEach(() => {
    useFishbowlStore.setState({
      roomId: null,
      joinCode: null,
      playerId: null,
      players: [],
      status: "lobby",
      currentRound: null,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });
  });

  /**
   * Regression coverage for a real reported bug: as several players joined
   * and submitted prompts around the same time, their prompt counts
   * sometimes stopped updating on the mobile client. Root cause: the REST
   * prompt-submission route does its DB write, then separately reads the
   * room's full current state and broadcasts it (see
   * backend/src/routes/prompts.ts + ws/gameSocket.ts's broadcastRoomState)
   * — two concurrent submissions' own read-and-broadcast round trips can
   * finish in either order, so a broadcast captured *before* another
   * player's prompt landed can still be *delivered* after the one that
   * already included it. The store applied whatever arrived last with no
   * ordering check, so that late-arriving-but-stale snapshot could
   * silently undo the fresher count the roster had just shown.
   */
  it("ignores a room-state whose latestEventNumber is older than one already applied, instead of letting it undo a newer count", () => {
    const fresher = roomState({
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 2 }],
      latestEventNumber: 5,
    });
    const stale = roomState({
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 1 }],
      latestEventNumber: 3,
    });

    useFishbowlStore.getState().applyRoomState(fresher);
    expect(useFishbowlStore.getState().players[0].promptCount).toBe(2);

    useFishbowlStore.getState().applyRoomState(stale);
    expect(useFishbowlStore.getState().players[0].promptCount).toBe(2);
  });

  it("still applies a room-state with a newer latestEventNumber", () => {
    useFishbowlStore.getState().applyRoomState(
      roomState({
        players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 1 }],
        latestEventNumber: 3,
      }),
    );
    useFishbowlStore.getState().applyRoomState(
      roomState({
        players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 2 }],
        latestEventNumber: 5,
      }),
    );

    expect(useFishbowlStore.getState().players[0].promptCount).toBe(2);
  });

  it("applies a room-state missing latestEventNumber (hand-built fixtures) rather than treating it as always-stale", () => {
    useFishbowlStore.getState().applyRoomState(
      roomState({
        players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 1 }],
        latestEventNumber: 3,
      }),
    );
    useFishbowlStore.getState().applyRoomState(
      roomState({
        players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 2 }],
      }),
    );

    expect(useFishbowlStore.getState().players[0].promptCount).toBe(2);
  });

  it("carries acceptedPromptsThisRound through, defaulting to empty for a fixture that omits it", () => {
    useFishbowlStore.getState().applyRoomState(
      roomState({
        currentRound: 1,
        acceptedPromptsThisRound: [
          { promptId: "p1", text: "Elephant", reactionCounts: { "😂": 1, "👍": 0, "👎": 0, "😍": 0, "😴": 0 } },
        ],
      }),
    );
    expect(useFishbowlStore.getState().acceptedPromptsThisRound).toEqual([
      { promptId: "p1", text: "Elephant", reactionCounts: { "😂": 1, "👍": 0, "👎": 0, "😍": 0, "😴": 0 } },
    ]);

    useFishbowlStore.getState().applyRoomState(roomState({ currentRound: 2 }));
    expect(useFishbowlStore.getState().acceptedPromptsThisRound).toEqual([]);
  });
});
