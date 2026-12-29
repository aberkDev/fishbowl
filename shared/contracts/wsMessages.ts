/**
 * Shared WebSocket message contract between backend/ and frontend/.
 *
 * This is the single source of truth for every message that crosses the
 * realtime channel. Both components import this file directly (relative
 * path) rather than duplicating the shapes. See ./wsMessages.md for the
 * human-readable description of when each message fires.
 *
 * Every message is NOT_IMPLEMENTED on the backend until its route/handler
 * is built out — see backend/src/ws/gameSocket.ts.
 */

export type RoomId = string;
export type PlayerId = string;
export type TeamId = string;
export type PromptId = string;
export type RoundOrdinal = 1 | 2 | 3;
export type RoundType = "taboo" | "charades" | "one-word";

// ---- Client -> Server ----

export type ClientToServerMessage =
  | { type: "join-room"; roomId: RoomId; playerId: PlayerId }
  | { type: "start-turn"; roomId: RoomId; turnId: string }
  | { type: "mark-correct"; roomId: RoomId; turnId: string; promptId: PromptId }
  | { type: "mark-skip"; roomId: RoomId; turnId: string; promptId: PromptId }
  | { type: "buzz-end-turn"; roomId: RoomId; turnId: string };

// ---- Server -> Client ----

export type ServerToClientMessage =
  | { type: "room-state"; roomId: RoomId; state: unknown /* RoomStateProjection, defined once persistence lands */ }
  | { type: "turn-started"; roomId: RoomId; turnId: string; clueGiverPlayerId: PlayerId; teamId: TeamId }
  | { type: "prompt-resolved"; roomId: RoomId; turnId: string; promptId: PromptId; outcome: "correct" | "skipped" }
  | { type: "turn-ended"; roomId: RoomId; turnId: string }
  | { type: "round-ended"; roomId: RoomId; round: RoundOrdinal }
  | { type: "game-ended"; roomId: RoomId }
  | { type: "error"; message: string };
