import { collections } from "../db/mongo.js";
import { generateId, generateJoinCode } from "./ids.js";
import { beginRound } from "./gameEngine.js";
import type {
  ActiveTurnProjection,
  PlayerProjection,
  RoomId,
  RoomStateProjection,
  RoomStatus,
  RoundOrdinal,
  Scores,
  TeamId,
} from "../../../shared/contracts/wsMessages.js";
import { PROMPTS_PER_PLAYER } from "../../../shared/contracts/wsMessages.js";

/**
 * Room/lobby persistence. `rooms` and `players` hold current state (what
 * the UI reads); `events` is the append-only log alongside them (per
 * FOUNDATION-PLAN's data model) — never updated or deleted from, written
 * here so a later recap/audit view has real history to read, even though
 * the live roster itself is projected straight from `players` for
 * simplicity rather than by folding the log.
 */

export interface CreatedRoom {
  roomId: RoomId;
  joinCode: string;
}

export async function createRoom(hostDisplayName: string): Promise<CreatedRoom> {
  const roomId = generateId();
  const joinCode = generateJoinCode();
  // _id is left to Mongo's default ObjectId; roomId/joinCode are plain
  // string fields queried on directly, rather than fighting the driver's
  // default ObjectId-typed _id to force it to hold our own UUID string.
  await collections.rooms().insertOne({
    roomId,
    joinCode,
    hostDisplayName,
    status: "lobby",
    createdAt: new Date(),
    currentRound: null,
    activeTurnId: null,
    activeTeamId: null,
    team1NextIndex: 0,
    team2NextIndex: 0,
    scores: { "team-1": 0, "team-2": 0 },
  });
  await appendEvent(roomId, "room-created", { hostDisplayName, joinCode });
  return { roomId, joinCode };
}

export async function findRoomByJoinCode(joinCode: string): Promise<{ roomId: RoomId } | null> {
  const room = await collections.rooms().findOne({ joinCode: joinCode.toUpperCase(), status: { $ne: "cancelled" } });
  return room ? { roomId: room.roomId as RoomId } : null;
}

async function roomExists(roomId: RoomId): Promise<boolean> {
  return (await collections.rooms().findOne({ roomId, status: { $ne: "cancelled" } })) !== null;
}

/** Host-only. Marks the room cancelled rather than deleting it, so the append-only event log still has a real end to the story. */
export async function cancelRoom(roomId: RoomId): Promise<boolean> {
  const result = await collections
    .rooms()
    .updateOne({ roomId, status: { $ne: "cancelled" } }, { $set: { status: "cancelled" } });
  if (result.matchedCount === 0) return false;

  await appendEvent(roomId, "room-cancelled", {});
  return true;
}

export async function addPlayer(roomId: RoomId, displayName: string): Promise<string | null> {
  if (!(await roomExists(roomId))) return null;

  const playerId = generateId();
  await collections.players().insertOne({
    playerId,
    roomId,
    displayName,
    teamId: null,
    joinedAt: new Date(),
  });
  await appendEvent(roomId, "player-joined", { playerId, displayName });
  return playerId;
}

/** A player leaving on their own (the "Leave game" button) rather than the host cancelling the room — just that one player drops out of the roster. */
export async function removePlayer(roomId: RoomId, playerId: string): Promise<boolean> {
  const result = await collections.players().deleteOne({ playerId, roomId });
  if (result.deletedCount === 0) return false;

  await appendEvent(roomId, "player-left", { playerId });
  return true;
}

export async function setPlayerTeam(roomId: RoomId, playerId: string, teamId: TeamId): Promise<boolean> {
  const result = await collections.players().updateOne({ playerId, roomId }, { $set: { teamId } });
  if (result.matchedCount === 0) return false;

  await appendEvent(roomId, "team-changed", { playerId, teamId });
  return true;
}

export type StartGameResult = "ok" | "not-first-player" | "no-such-room" | "teams-incomplete";

/**
 * Only the player who joined first (earliest joinedAt) may start the
 * game, but they may do so at any point — the frontend is responsible
 * for warning them first if anyone still has unsubmitted prompts; this
 * never blocks on that itself. Idempotent: starting an already-started
 * room just succeeds without re-running the transition. Both teams need
 * at least one player — round 1 needs a real first clue-giver to open
 * with, and there's nobody to award the other team's points to otherwise.
 */
export async function startGame(roomId: RoomId, playerId: string): Promise<StartGameResult> {
  const room = await collections.rooms().findOne({ roomId, status: { $ne: "cancelled" } });
  if (!room) return "no-such-room";

  const firstPlayer = await collections.players().find({ roomId }).sort({ joinedAt: 1 }).limit(1).next();
  if (!firstPlayer || firstPlayer.playerId !== playerId) return "not-first-player";

  if (room.status === "lobby") {
    const team1Count = await collections.players().countDocuments({ roomId, teamId: "team-1" });
    const team2Count = await collections.players().countDocuments({ roomId, teamId: "team-2" });
    if (team1Count === 0 || team2Count === 0) return "teams-incomplete";

    await collections.rooms().updateOne({ roomId }, { $set: { status: "in-progress" } });
    await appendEvent(roomId, "game-started", { startedBy: playerId });
    await beginRound(roomId, 1);
  }
  return "ok";
}

/** A plain count of this room's append-only event log — see the module comment above. Monotonically increasing, so a client can tell whether it's missed anything since the last snapshot it saw without diffing the snapshot's own contents. */
export async function getLatestEventNumber(roomId: RoomId): Promise<number> {
  return collections.events().countDocuments({ roomId });
}

export async function getRoomState(roomId: RoomId): Promise<RoomStateProjection | null> {
  const room = await collections.rooms().findOne({ roomId, status: { $ne: "cancelled" } });
  if (!room) return null;

  const players = await collections.players().find({ roomId }).sort({ joinedAt: 1 }).toArray();
  const promptCounts = await countPromptsByPlayer(roomId);

  const projected: PlayerProjection[] = players.map((p) => ({
    playerId: p.playerId as string,
    displayName: p.displayName as string,
    teamId: (p.teamId as TeamId | null) ?? null,
    promptCount: promptCounts.get(p.playerId as string) ?? 0,
  }));

  return {
    roomId,
    joinCode: room.joinCode as string,
    status: room.status as RoomStatus,
    players: projected,
    currentRound: (room.currentRound as RoundOrdinal | null) ?? null,
    scores: (room.scores as Scores | undefined) ?? { "team-1": 0, "team-2": 0 },
    activeTurn: await projectActiveTurn(roomId, room.activeTurnId as string | null | undefined),
    teamNextIndex: {
      "team-1": (room.team1NextIndex as number | undefined) ?? 0,
      "team-2": (room.team2NextIndex as number | undefined) ?? 0,
    },
    latestEventNumber: await getLatestEventNumber(roomId),
  };
}

async function projectActiveTurn(roomId: RoomId, activeTurnId: string | null | undefined): Promise<ActiveTurnProjection | null> {
  if (!activeTurnId) return null;

  const turn = await collections.turns().findOne({ turnId: activeTurnId });
  if (!turn) return null;

  const round = turn.round as RoundOrdinal;
  const roundDoc = await collections.rounds().findOne({ roomId, round, endedAt: null });
  const queuedCount = (roundDoc?.queue as string[] | undefined)?.length ?? 0;
  // The prompt currently "in hand" (already popped off the queue once the turn started) still counts as remaining.
  const promptsRemainingInRound = queuedCount + (turn.currentPromptId ? 1 : 0);

  return {
    turnId: turn.turnId as string,
    round,
    teamId: turn.teamId as TeamId,
    clueGiverPlayerId: turn.clueGiverPlayerId as string,
    startedAt: turn.startedAt ? (turn.startedAt as Date).toISOString() : null,
    endsAt: turn.endsAt ? (turn.endsAt as Date).toISOString() : null,
    secondsAllotted: turn.secondsAllotted as number,
    skipsRemaining: turn.skipsRemaining as number,
    promptsRemainingInRound,
  };
}

async function countPromptsByPlayer(roomId: RoomId): Promise<Map<string, number>> {
  const rows = await collections
    .prompts()
    .aggregate<{ _id: string; count: number }>([
      { $match: { roomId } },
      { $group: { _id: "$playerId", count: { $sum: 1 } } },
    ])
    .toArray();
  return new Map(rows.map((r) => [r._id, r.count]));
}

export type SubmitPromptResult =
  | { ok: true; promptId: string }
  | { ok: false; reason: "no-such-player" | "limit-reached" };

/** Players submit exactly PROMPTS_PER_PLAYER (3) prompts each — further submissions are rejected, not silently accepted. */
export async function submitPrompt(roomId: RoomId, playerId: string, text: string): Promise<SubmitPromptResult> {
  if (!(await roomExists(roomId))) return { ok: false, reason: "no-such-player" };
  const player = await collections.players().findOne({ playerId, roomId });
  if (!player) return { ok: false, reason: "no-such-player" };

  const existingCount = await collections.prompts().countDocuments({ roomId, playerId });
  if (existingCount >= PROMPTS_PER_PLAYER) return { ok: false, reason: "limit-reached" };

  const promptId = generateId();
  await collections.prompts().insertOne({
    promptId,
    roomId,
    playerId,
    text,
    createdAt: new Date(),
  });
  await appendEvent(roomId, "prompt-submitted", { promptId, playerId });
  return { ok: true, promptId };
}

async function appendEvent(roomId: RoomId, type: string, payload: unknown): Promise<void> {
  await collections.events().insertOne({ roomId, type, payload, at: new Date() });
}
