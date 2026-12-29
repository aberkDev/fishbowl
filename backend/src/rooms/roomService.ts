import { collections } from "../db/mongo.js";
import { generateId, generateJoinCode } from "./ids.js";
import type {
  PlayerProjection,
  RoomId,
  RoomStateProjection,
  TeamId,
} from "../../../shared/contracts/wsMessages.js";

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
  });
  await appendEvent(roomId, "room-created", { hostDisplayName, joinCode });
  return { roomId, joinCode };
}

export async function findRoomByJoinCode(joinCode: string): Promise<{ roomId: RoomId } | null> {
  const room = await collections.rooms().findOne({ joinCode: joinCode.toUpperCase() });
  return room ? { roomId: room.roomId as RoomId } : null;
}

async function roomExists(roomId: RoomId): Promise<boolean> {
  return (await collections.rooms().findOne({ roomId })) !== null;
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

export async function setPlayerTeam(roomId: RoomId, playerId: string, teamId: TeamId): Promise<boolean> {
  const result = await collections.players().updateOne({ playerId, roomId }, { $set: { teamId } });
  if (result.matchedCount === 0) return false;

  await appendEvent(roomId, "team-changed", { playerId, teamId });
  return true;
}

export async function getRoomState(roomId: RoomId): Promise<RoomStateProjection | null> {
  const room = await collections.rooms().findOne({ roomId });
  if (!room) return null;

  const players = await collections.players().find({ roomId }).sort({ joinedAt: 1 }).toArray();
  const projected: PlayerProjection[] = players.map((p) => ({
    playerId: p.playerId as string,
    displayName: p.displayName as string,
    teamId: (p.teamId as TeamId | null) ?? null,
  }));

  return { roomId, joinCode: room.joinCode as string, players: projected };
}

async function appendEvent(roomId: RoomId, type: string, payload: unknown): Promise<void> {
  await collections.events().insertOne({ roomId, type, payload, at: new Date() });
}
