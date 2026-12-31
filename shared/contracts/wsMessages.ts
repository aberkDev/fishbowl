/**
 * Shared WebSocket message contract between backend/ and frontend/.
 *
 * This is the single source of truth for every message that crosses the
 * realtime channel. Both components import this file directly (relative
 * path) rather than duplicating the shapes. See ./wsMessages.md for the
 * human-readable description of when each message fires.
 *
 * Everything here is real and implemented — see backend/src/ws/gameSocket.ts
 * and backend/src/rooms/gameEngine.ts for round 1 (taboo)/round 2
 * (charades)/round 3 (one-word) turn-by-turn play.
 */

export type RoomId = string;
export type PlayerId = string;
export type TeamId = "team-1" | "team-2";
export type PromptId = string;
export type TurnId = string;
export type RoundOrdinal = 1 | 2 | 3;
export type RoundType = "taboo" | "charades" | "one-word";

export const ROUND_TYPES: Record<RoundOrdinal, RoundType> = {
  1: "taboo",
  2: "charades",
  3: "one-word",
};

/** Every turn starts with this many seconds, except a turn that continues a round that ended mid-turn — that one gets whatever time its clue-giver had left. */
export const TURN_SECONDS = 45;

/** Each clue-giver gets exactly one skip per turn. */
export const SKIPS_PER_TURN = 1;

export interface PlayerProjection {
  playerId: PlayerId;
  displayName: string;
  teamId: TeamId | null;
  /** How many of their 3 prompts this player has submitted so far. */
  promptCount: number;
}

export const PROMPTS_PER_PLAYER = 3;

/**
 * The fixed set of five reactions a player can leave on any prompt
 * that's just been accepted this round — a lightweight, anonymous,
 * uncapped tally (no one-reaction-per-player enforcement, same as
 * `give-props`) kept purely in the backend's in-memory broadcast state,
 * not persisted. Each prompt's own `playerId` (already stored durably in
 * the `prompts` collection — see roomService.ts) is what a later "best/
 * worst prompt" feature would join these counts against; nothing here
 * does that joining yet.
 */
export const PROMPT_REACTIONS = ["😂", "👍", "👎", "😍", "😴"] as const;
export type PromptReaction = (typeof PROMPT_REACTIONS)[number];
export type PromptReactionCounts = Record<PromptReaction, number>;

/**
 * "lobby" until the first-joined player starts the game. "in-progress"
 * for rounds 1-3. "completed" once round 3's prompt pool is exhausted.
 */
export type RoomStatus = "lobby" | "in-progress" | "completed";

export type Scores = Record<TeamId, number>;

/**
 * The live state of whoever's turn it conceptually is. `startedAt`/`endsAt`
 * are null until that player actually taps "Start" — up to then everyone
 * just sees who's up next. Never carries the current prompt's text (only
 * the clue-giver's own socket gets that, via `your-prompt`) so it's safe
 * to broadcast to every client, including the TV.
 */
export interface ActiveTurnProjection {
  turnId: TurnId;
  round: RoundOrdinal;
  teamId: TeamId;
  clueGiverPlayerId: PlayerId;
  startedAt: string | null;
  /** The authoritative deadline every client renders its own countdown against, once started. */
  endsAt: string | null;
  secondsAllotted: number;
  skipsRemaining: number;
  promptsRemainingInRound: number;
}

/**
 * The room's full live state: lobby roster plus round/score/turn state
 * (scores start at zero at room creation, before there's anything to
 * play for — simpler than a null to branch on everywhere).
 */
export interface RoomStateProjection {
  roomId: RoomId;
  joinCode: string;
  status: RoomStatus;
  players: PlayerProjection[];
  currentRound: RoundOrdinal | null;
  scores: Scores;
  activeTurn: ActiveTurnProjection | null;
  /**
   * Per team, the index (into that team's own players, in the same
   * joinedAt order `players` is already sorted by) of whoever is up for
   * that team right now, or will be the next time play returns to them.
   * Lets any client build a "batting order" view — current clue-giver
   * and "up next" — for both teams without knowing the turn-by-turn
   * history, just this one pointer per team.
   */
  teamNextIndex: Record<TeamId, number>;
  /**
   * How many events this room has recorded so far (a plain count of the
   * append-only `events` log — see roomService.ts), as of when this
   * snapshot was built. Optional only so existing test fixtures that
   * construct a RoomStateProjection by hand don't all need updating —
   * the real server always sets it. Lets a client that's been pushed
   * this snapshot recognize, later, whether it's since fallen behind
   * (see "status-check"/"status-check-result" below and
   * connectToRoomResilient on the frontend) without needing to diff the
   * snapshot's own contents. Also doubles as an ordering key: a
   * REST-triggered broadcast (e.g. prompt submission) reads then sends
   * this projection as two separate steps, so two concurrent writers'
   * own round trips can be delivered out of order — useFishbowlStore's
   * applyRoomState uses this field to drop a snapshot strictly older
   * than one it's already applied, rather than letting a late-arriving
   * stale one undo a fresher count on screen.
   */
  latestEventNumber?: number;
}

// ---- Client -> Server ----

export type ClientToServerMessage =
  | { type: "join-room"; roomId: RoomId; displayName: string }
  | { type: "join-team"; roomId: RoomId; playerId: PlayerId; teamId: TeamId }
  | { type: "leave-room"; roomId: RoomId; playerId: PlayerId }
  // Only the first player to join (players[0] in the roster, sorted by
  // joinedAt) may send this — anyone else gets an error back. Allowed at
  // any point, even if players still have unsubmitted prompts; warning
  // about that is purely a client-side confirmation before sending this.
  | { type: "start-game"; roomId: RoomId; playerId: PlayerId }
  // Only the designated clue-giver (RoomStateProjection.activeTurn.
  // clueGiverPlayerId) may send this, and only while that turn hasn't
  // started yet.
  | { type: "start-turn"; roomId: RoomId; playerId: PlayerId }
  | { type: "mark-correct"; roomId: RoomId; playerId: PlayerId; turnId: TurnId }
  | { type: "mark-skip"; roomId: RoomId; playerId: PlayerId; turnId: TurnId }
  // Any player can send this for any other player (or themselves) at any
  // time — a lightweight crowd-reaction, not tied to a turn. Doesn't
  // touch scores itself yet (see props-given below); that's future work.
  | { type: "give-props"; roomId: RoomId; playerId: PlayerId }
  // Any player can react to any prompt that's been accepted this round,
  // any number of times — see PROMPT_REACTIONS above.
  | { type: "react-to-prompt"; roomId: RoomId; promptId: PromptId; reaction: PromptReaction }
  // A lightweight round-trip ping sent by connectToRoomResilient on a
  // timer (see frontend/src/ws/socket.ts) — doesn't change anything
  // itself. Answered with the room's current latestEventNumber so the
  // sender can tell whether it's quietly fallen behind even though its
  // socket still looks open, and reconnect to re-sync if so.
  | { type: "status-check"; roomId: RoomId };

// ---- Server -> Client ----

export type ServerToClientMessage =
  // Sent only to the socket that just joined, carrying the playerId the
  // server assigned it (the client has no id of its own to offer — it
  // only knows its displayName).
  | { type: "joined"; roomId: RoomId; playerId: PlayerId }
  | { type: "room-state"; roomId: RoomId; state: RoomStateProjection }
  | {
      type: "turn-started";
      roomId: RoomId;
      turnId: TurnId;
      round: RoundOrdinal;
      teamId: TeamId;
      clueGiverPlayerId: PlayerId;
      endsAt: string;
      secondsAllotted: number;
    }
  // Sent only to the clue-giver's own socket — the one place the actual
  // prompt text goes out, so nobody else (teammates included) can see it.
  // Fires once when a turn starts, and again after every correct/skip.
  | { type: "your-prompt"; roomId: RoomId; turnId: TurnId; promptId: PromptId; text: string }
  // `text` is only present for "correct" (the room already knows the
  // answer — the clue-giver's team just said it out loud); omitted for
  // "skipped" so a skipped prompt isn't spoiled before it resurfaces.
  | {
      type: "prompt-resolved";
      roomId: RoomId;
      turnId: TurnId;
      promptId: PromptId;
      outcome: "correct" | "skipped";
      text?: string;
    }
  | { type: "turn-ended"; roomId: RoomId; turnId: TurnId; reason: "timeout" | "round-complete" }
  | { type: "round-ended"; roomId: RoomId; round: RoundOrdinal }
  | { type: "game-ended"; roomId: RoomId }
  | { type: "room-cancelled"; roomId: RoomId }
  // Broadcast to everyone (including the TV) the moment someone gives a
  // player props — purely a live crowd-reaction cue for now (the host
  // screen floods that player's tile with an applaud animation); no
  // score or persisted state changes yet. `playerId` is who *received*
  // the props, not who gave them — this is anonymous by design.
  | { type: "props-given"; roomId: RoomId; playerId: PlayerId }
  // Broadcast to everyone right after a `react-to-prompt` succeeds, with
  // that prompt's full updated tally (the server is authoritative — a
  // client never adds reaction counts up itself).
  | { type: "prompt-reaction-updated"; roomId: RoomId; promptId: PromptId; counts: PromptReactionCounts }
  // Reply to "status-check", sent only to the socket that asked —
  // never broadcast.
  | { type: "status-check-result"; roomId: RoomId; latestEventNumber: number }
  | { type: "error"; message: string };
