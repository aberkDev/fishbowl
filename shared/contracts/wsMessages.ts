/**
 * Shared WebSocket message contract between backend/ and frontend/.
 *
 * This is the single source of truth for every message that crosses the
 * realtime channel. Both components import this file directly (relative
 * path) rather than duplicating the shapes. See ./wsMessages.md for the
 * human-readable description of when each message fires.
 *
 * The lobby messages (join-room/join-team/leave-room/start-game/joined/
 * room-state) are real and implemented. The in-game turn messages
 * (start-turn/mark-correct/etc.) are still NOT_IMPLEMENTED on the backend
 * until the actual round-by-round game is built — see
 * backend/src/ws/gameSocket.ts.
 */

export type RoomId = string;
export type PlayerId = string;
export type TeamId = "team-1" | "team-2";
export type PromptId = string;
export type RoundOrdinal = 1 | 2 | 3;
export type RoundType = "taboo" | "charades" | "one-word";

export interface PlayerProjection {
  playerId: PlayerId;
  displayName: string;
  teamId: TeamId | null;
  /** How many of their 3 prompts this player has submitted so far. */
  promptCount: number;
}

export const PROMPTS_PER_PLAYER = 3;

/**
 * "lobby" until the first-joined player starts the game; "in-progress"
 * from then on. The actual round-by-round gameplay (taboo/charades/
 * one-word) isn't built yet — "in-progress" for now just means the lobby
 * (team-picking, prompt submission) is closed, pending that.
 */
export type RoomStatus = "lobby" | "in-progress";

/** The lobby roster: who's joined and which team (if any) they've picked. */
export interface RoomStateProjection {
  roomId: RoomId;
  joinCode: string;
  status: RoomStatus;
  players: PlayerProjection[];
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
  | { type: "start-turn"; roomId: RoomId; turnId: string }
  | { type: "mark-correct"; roomId: RoomId; turnId: string; promptId: PromptId }
  | { type: "mark-skip"; roomId: RoomId; turnId: string; promptId: PromptId }
  | { type: "buzz-end-turn"; roomId: RoomId; turnId: string };

// ---- Server -> Client ----

export type ServerToClientMessage =
  // Sent only to the socket that just joined, carrying the playerId the
  // server assigned it (the client has no id of its own to offer — it
  // only knows its displayName).
  | { type: "joined"; roomId: RoomId; playerId: PlayerId }
  | { type: "room-state"; roomId: RoomId; state: RoomStateProjection }
  | { type: "turn-started"; roomId: RoomId; turnId: string; clueGiverPlayerId: PlayerId; teamId: TeamId }
  | { type: "prompt-resolved"; roomId: RoomId; turnId: string; promptId: PromptId; outcome: "correct" | "skipped" }
  | { type: "turn-ended"; roomId: RoomId; turnId: string }
  | { type: "round-ended"; roomId: RoomId; round: RoundOrdinal }
  | { type: "game-ended"; roomId: RoomId }
  | { type: "room-cancelled"; roomId: RoomId }
  | { type: "error"; message: string };
