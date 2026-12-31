import { create } from "zustand";
import type {
  AcceptedRoundPrompt,
  ActiveTurnProjection,
  PlayerProjection,
  RoomStateProjection,
  RoomStatus,
  RoundOrdinal,
  Scores,
  TeamId,
} from "../../../shared/contracts/wsMessages";

/**
 * Global client state. This is the seam where WebSocket "room-state"
 * pushes get applied — both HostView and PlayView read the same roster
 * (and once a game's underway, the same round/score/turn state) out of
 * here, each rendered through its own component. Never holds the actual
 * prompt text for the active turn — that's deliberately private to
 * whichever component is the clue-giver (see PlayView's own local state),
 * never broadcast into this shared store.
 */
interface FishbowlState {
  helloMessage: string | null;
  setHelloMessage: (message: string) => void;

  roomId: string | null;
  joinCode: string | null;
  /** Only set on the player that owns this browser tab — the host never joins as a player. */
  playerId: string | null;
  players: PlayerProjection[];
  /** "lobby" until the first-joined player starts the game; "completed" once round 3 is exhausted. */
  status: RoomStatus;
  currentRound: RoundOrdinal | null;
  scores: Scores;
  activeTurn: ActiveTurnProjection | null;
  /** Per team: the index into that team's own roster (joinedAt order) of whoever's up now/next for them — see ActiveTurnProjection's doc comment on the server side. */
  teamNextIndex: Record<TeamId, number>;
  /** Every prompt accepted so far in `currentRound`, with its live reaction tally — see RoomStateProjection.acceptedPromptsThisRound. Seeds useRoundPromptFeed so a mid-round refresh/reconnect doesn't lose this. */
  acceptedPromptsThisRound: AcceptedRoundPrompt[];
  /**
   * The latestEventNumber of the most recent room-state actually applied —
   * not exposed to components, just applyRoomState's own ordering check.
   * A REST-triggered broadcast (e.g. prompt submission) reads the room's
   * state and sends it as two separate steps, so two concurrent
   * submissions' own read+send round trips can finish, and arrive at a
   * client, in either order. Without this, a snapshot captured *before*
   * another player's prompt landed could still be delivered *after* one
   * that already included it, undoing that player's count on screen.
   */
  latestEventNumber: number | null;

  setRoom: (roomId: string, joinCode: string) => void;
  setPlayerId: (playerId: string) => void;
  applyRoomState: (state: RoomStateProjection) => void;
  leaveRoom: () => void;
}

const ZERO_SCORES: Scores = { "team-1": 0, "team-2": 0 };
const ZERO_ROTATION: Record<TeamId, number> = { "team-1": 0, "team-2": 0 };

export const useFishbowlStore = create<FishbowlState>((set, get) => ({
  helloMessage: null,
  setHelloMessage: (message) => set({ helloMessage: message }),

  roomId: null,
  joinCode: null,
  playerId: null,
  players: [],
  status: "lobby",
  currentRound: null,
  scores: ZERO_SCORES,
  activeTurn: null,
  teamNextIndex: ZERO_ROTATION,
  latestEventNumber: null,
  acceptedPromptsThisRound: [],

  setRoom: (roomId, joinCode) => set({ roomId, joinCode }),
  setPlayerId: (playerId) => set({ playerId }),
  applyRoomState: (state) => {
    const current = get().latestEventNumber;
    // Only ever skip a snapshot strictly older than one already applied —
    // a hand-built fixture omitting latestEventNumber (undefined) still
    // applies normally, same as an equal or newer one does.
    if (current != null && state.latestEventNumber != null && state.latestEventNumber < current) return;

    set({
      roomId: state.roomId,
      joinCode: state.joinCode,
      players: state.players,
      status: state.status,
      currentRound: state.currentRound,
      scores: state.scores,
      activeTurn: state.activeTurn,
      teamNextIndex: state.teamNextIndex,
      latestEventNumber: state.latestEventNumber ?? current,
      acceptedPromptsThisRound: state.acceptedPromptsThisRound ?? [],
    });
  },
  leaveRoom: () =>
    set({
      roomId: null,
      joinCode: null,
      playerId: null,
      players: [],
      status: "lobby",
      currentRound: null,
      scores: ZERO_SCORES,
      activeTurn: null,
      teamNextIndex: ZERO_ROTATION,
      latestEventNumber: null,
      acceptedPromptsThisRound: [],
    }),
}));
