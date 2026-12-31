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
 * that's just been accepted this round — toggleable, and capped at one
 * of each per player per prompt (see roomService.ts's
 * recordPromptReaction and its promptReactions collection): tapping a
 * reaction you've already given removes it instead of adding another.
 * The aggregate tally is persisted on the prompt's own document
 * alongside its text and `playerId`, which is exactly what the
 * end-of-game summary's funniest/most-disliked-prompt highlights join
 * against — see GameSummaryProjection below.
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
  /**
   * Every prompt accepted ("correct") so far in `currentRound`, oldest
   * first, with its live reaction tally — the exact shape both HostView
   * and PlayView otherwise build live from "prompt-resolved"/
   * "prompt-reaction-updated" broadcasts (see useRoundPromptFeed on the
   * frontend), but computed fresh from durable state here so a client
   * that (re)connects mid-round — a phone or the TV refreshed, or a
   * dropped socket reconnecting — gets the same list back instead of
   * starting from nothing. Empty whenever currentRound is null. Optional
   * only so hand-built test fixtures that predate this field don't all
   * need updating; the real server always sets it.
   */
  acceptedPromptsThisRound?: AcceptedRoundPrompt[];
}

/** One prompt accepted so far in the room's current round — see RoomStateProjection.acceptedPromptsThisRound. */
export interface AcceptedRoundPrompt {
  promptId: PromptId;
  text: string;
  reactionCounts: PromptReactionCounts;
}

/**
 * One player's standing in the end-of-game summary (see
 * GameSummaryProjection below): points, and the two things they're
 * earned from. `points = 100 * acceptedPrompts + 20 * propsReceived` —
 * acceptedPrompts counts a prompt only for whoever was clue-giving when
 * their team guessed it, never its author; propsReceived counts every
 * "give-props" tap this player was ever the target of, regardless of
 * who sent it (props are anonymous — see "give-props" above).
 */
export interface PlayerStanding {
  playerId: PlayerId;
  displayName: string;
  teamId: TeamId;
  points: number;
  acceptedPrompts: number;
  propsReceived: number;
}

/** A single submitted prompt singled out for a reaction tally extreme (most 😂, most 👎, ...) — who wrote it, alongside its full reaction breakdown. */
export interface PromptHighlight {
  promptId: PromptId;
  text: string;
  authorPlayerId: PlayerId;
  authorDisplayName: string;
  reactionCounts: PromptReactionCounts;
}

/** Whoever tapped "Start" on their turn soonest after it became theirs to start — the gap between a turn opening (RoundOrdinal's clue-giver being decided) and them actually starting it, not any part of the turn itself. */
export interface FastestStart {
  playerId: PlayerId;
  displayName: string;
  teamId: TeamId;
  seconds: number;
}

/**
 * The full end-of-game recap — GET /rooms/:roomId/results. Computed on
 * demand from durable state (prompts' reaction tallies, the events log,
 * turns' timing) rather than kept up to date as the game goes, since
 * it's only ever requested once a room reaches "completed".
 */
export interface GameSummaryProjection {
  roomId: RoomId;
  scores: Scores;
  /** Null when the two teams tied — there's no "the winning team" for the MVP rule below to apply to. */
  winningTeamId: TeamId | null;
  /**
   * The highest-points player on the winning team specifically (not
   * just the highest overall) — null only if that team somehow has no
   * players at all. On a tie (winningTeamId null), this falls back to
   * the highest-points player across both teams instead, since there's
   * no winning team to restrict to.
   */
  mvp: PlayerStanding | null;
  /** Every player, both teams, sorted by points descending (ties broken by joinedAt ascending — whoever was in the room longer ranks first). */
  standings: PlayerStanding[];
  /** The submitted prompt with the most 😂 reactions — null if no prompt ever got one. */
  funniestPrompt: PromptHighlight | null;
  /** The submitted prompt with the most 👎 reactions — null if no prompt ever got one. */
  mostDislikedPrompt: PromptHighlight | null;
  /** Null if no turn in the game ever actually got started (e.g. a room cancelled or ended with an empty prompt pool before anyone could tap Start). */
  fastestStart: FastestStart | null;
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
  // Any player can react to any prompt that's been accepted this round —
  // toggling the same reaction twice removes it; see PROMPT_REACTIONS above.
  | { type: "react-to-prompt"; roomId: RoomId; promptId: PromptId; playerId: PlayerId; reaction: PromptReaction }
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
  // client never adds reaction counts up itself). Whether *this*
  // particular tap just added or removed the tapping player's own
  // reaction isn't in this broadcast (it's the same payload for everyone,
  // and that's only meaningful to the one player who tapped) — the
  // tapping client tracks its own on/off state locally instead.
  | { type: "prompt-reaction-updated"; roomId: RoomId; promptId: PromptId; counts: PromptReactionCounts }
  // Reply to "status-check", sent only to the socket that asked —
  // never broadcast.
  | { type: "status-check-result"; roomId: RoomId; latestEventNumber: number }
  | { type: "error"; message: string };
