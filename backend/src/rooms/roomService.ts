import { collections } from "../db/mongo.js";
import { generateId, generateJoinCode } from "./ids.js";
import { beginRound } from "./gameEngine.js";
import type {
  AcceptedRoundPrompt,
  ActiveTurnProjection,
  FastestStart,
  GameSummaryProjection,
  PlayerProjection,
  PlayerStanding,
  PromptHighlight,
  PromptReaction,
  PromptReactionCounts,
  RoomId,
  RoomStateProjection,
  RoomStatus,
  RoundOrdinal,
  Scores,
  TeamId,
} from "../../../shared/contracts/wsMessages.js";
import { PROMPT_REACTIONS, PROMPTS_PER_PLAYER } from "../../../shared/contracts/wsMessages.js";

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

export type AdjustScoreResult =
  | { ok: true; scores: Scores }
  | { ok: false; reason: "no-such-room" | "not-in-progress" };

/**
 * Host-only manual correction — a "-1 Penalty" (e.g. unsportsmanlike
 * conduct), or undoing one with "+1" — for whatever a host can't fix any
 * other way. Clamped so a team's score never drops below zero. Only
 * allowed while a game is actually "in-progress": the lobby has no score
 * to correct, and the final score shouldn't move once the game (and its
 * end-of-game summary) is "completed".
 */
export async function adjustScore(roomId: RoomId, teamId: TeamId, delta: 1 | -1): Promise<AdjustScoreResult> {
  const room = await collections.rooms().findOne({ roomId, status: { $ne: "cancelled" } });
  if (!room) return { ok: false, reason: "no-such-room" };
  if (room.status !== "in-progress") return { ok: false, reason: "not-in-progress" };

  const scores = (room.scores as Scores | undefined) ?? { "team-1": 0, "team-2": 0 };
  const newScore = Math.max(0, scores[teamId] + delta);
  await collections.rooms().updateOne({ roomId }, { $set: { [`scores.${teamId}`]: newScore } });
  await appendEvent(roomId, "score-adjusted", { teamId, delta, newScore });

  return { ok: true, scores: { ...scores, [teamId]: newScore } };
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

  const currentRound = (room.currentRound as RoundOrdinal | null) ?? null;

  return {
    roomId,
    joinCode: room.joinCode as string,
    status: room.status as RoomStatus,
    players: projected,
    currentRound,
    scores: (room.scores as Scores | undefined) ?? { "team-1": 0, "team-2": 0 },
    activeTurn: await projectActiveTurn(roomId, room.activeTurnId as string | null | undefined),
    teamNextIndex: {
      "team-1": (room.team1NextIndex as number | undefined) ?? 0,
      "team-2": (room.team2NextIndex as number | undefined) ?? 0,
    },
    latestEventNumber: await getLatestEventNumber(roomId),
    acceptedPromptsThisRound: currentRound == null ? [] : await getAcceptedPromptsForRound(roomId, currentRound),
  };
}

/**
 * Every prompt accepted ("correct") so far in this round, oldest first,
 * with its live reaction tally — rebuilt from the durable `events` log
 * and the `prompts` collection's own persisted reactionCounts, rather
 * than kept anywhere in memory, so a client that (re)connects mid-round
 * sees exactly what it would have if it had never disconnected. See
 * RoomStateProjection.acceptedPromptsThisRound.
 */
async function getAcceptedPromptsForRound(roomId: RoomId, round: RoundOrdinal): Promise<AcceptedRoundPrompt[]> {
  const acceptedEvents = await collections
    .events()
    .find({ roomId, type: "prompt-correct", "payload.round": round })
    .sort({ at: 1 })
    .toArray();

  const entries: AcceptedRoundPrompt[] = [];
  for (const event of acceptedEvents) {
    const promptId = (event.payload as { promptId: string }).promptId;
    const promptDoc = await collections.prompts().findOne({ roomId, promptId });
    if (!promptDoc) continue; // shouldn't happen, but a missing prompt is simply left out rather than crashing the whole snapshot
    entries.push({
      promptId,
      text: promptDoc.text as string,
      reactionCounts: { ...emptyReactionCounts(), ...(promptDoc.reactionCounts as Partial<PromptReactionCounts> | undefined) },
    });
  }
  return entries;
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

function emptyReactionCounts(): PromptReactionCounts {
  return Object.fromEntries(PROMPT_REACTIONS.map((reaction) => [reaction, 0])) as PromptReactionCounts;
}

/** One player's react-to-prompt tap toggles that single reaction for that player on/off (capped at one each — see promptReactions) and persists the prompt's updated tally (durable — survives a restart, unlike the in-memory tally this replaced). `active` says which way *this* tap just went, for the tapping player's own button state. Null if the prompt doesn't exist. */
export async function recordPromptReaction(
  roomId: RoomId,
  promptId: string,
  playerId: string,
  reaction: PromptReaction,
): Promise<{ counts: PromptReactionCounts; active: boolean } | null> {
  const prompt = await collections.prompts().findOne({ roomId, promptId });
  if (!prompt) return null;

  const existing = await collections.promptReactions().findOne({ roomId, promptId, playerId, reaction });
  const delta = existing ? -1 : 1;
  if (existing) {
    await collections.promptReactions().deleteOne({ _id: existing._id });
  } else {
    await collections.promptReactions().insertOne({ roomId, promptId, playerId, reaction });
  }

  const updated = await collections
    .prompts()
    .findOneAndUpdate({ roomId, promptId }, { $inc: { [`reactionCounts.${reaction}`]: delta } }, { returnDocument: "after" });

  return {
    counts: { ...emptyReactionCounts(), ...(updated?.reactionCounts as Partial<PromptReactionCounts> | undefined) },
    active: !existing,
  };
}

/** A "give-props" tap is anonymous and untied to any turn — just a durable count of who's been the *target*, logged to the event stream rather than the player doc itself (same spirit as prompt reactions). Feeds the end-of-game summary's per-player points. */
export async function recordPropsGiven(roomId: RoomId, targetPlayerId: string): Promise<void> {
  await appendEvent(roomId, "props-given", { targetPlayerId });
}

const ACCEPTED_PROMPT_POINTS = 100;
const PROPS_RECEIVED_POINTS = 20;

async function countAcceptedPromptsByClueGiver(roomId: RoomId): Promise<Map<string, number>> {
  const rows = await collections
    .events()
    .aggregate<{ _id: string; count: number }>([
      { $match: { roomId, type: "prompt-correct" } },
      { $group: { _id: "$payload.clueGiverPlayerId", count: { $sum: 1 } } },
    ])
    .toArray();
  return new Map(rows.map((r) => [r._id, r.count]));
}

async function countPropsReceivedByPlayer(roomId: RoomId): Promise<Map<string, number>> {
  const rows = await collections
    .events()
    .aggregate<{ _id: string; count: number }>([
      { $match: { roomId, type: "props-given" } },
      { $group: { _id: "$payload.targetPlayerId", count: { $sum: 1 } } },
    ])
    .toArray();
  return new Map(rows.map((r) => [r._id, r.count]));
}

async function getTopReactedPrompt(roomId: RoomId, reaction: PromptReaction): Promise<PromptHighlight | null> {
  const prompts = await collections
    .prompts()
    .find({ roomId, [`reactionCounts.${reaction}`]: { $gt: 0 } })
    .sort({ [`reactionCounts.${reaction}`]: -1 })
    .limit(1)
    .toArray();
  if (prompts.length === 0) return null;

  const prompt = prompts[0];
  const author = await collections.players().findOne({ roomId, playerId: prompt.playerId });
  return {
    promptId: prompt.promptId as string,
    text: prompt.text as string,
    authorPlayerId: prompt.playerId as string,
    authorDisplayName: (author?.displayName as string | undefined) ?? "Unknown",
    reactionCounts: { ...emptyReactionCounts(), ...(prompt.reactionCounts as Partial<PromptReactionCounts> | undefined) },
  };
}

/** The gap between a turn opening (becoming theirs to start) and them actually tapping "Start" — never any part of the turn itself. Only considers turns that actually started; a game with none (e.g. cancelled before the first Start) has no fastest-start to report. */
async function getFastestStart(roomId: RoomId): Promise<FastestStart | null> {
  const turns = await collections
    .turns()
    .find({ roomId, startedAt: { $ne: null }, createdAt: { $ne: null } })
    .toArray();

  let best: { clueGiverPlayerId: string; teamId: TeamId; seconds: number } | null = null;
  for (const turn of turns) {
    const seconds = ((turn.startedAt as Date).getTime() - (turn.createdAt as Date).getTime()) / 1000;
    if (best === null || seconds < best.seconds) {
      best = { clueGiverPlayerId: turn.clueGiverPlayerId as string, teamId: turn.teamId as TeamId, seconds };
    }
  }
  if (!best) return null;

  const player = await collections.players().findOne({ roomId, playerId: best.clueGiverPlayerId });
  return {
    playerId: best.clueGiverPlayerId,
    displayName: (player?.displayName as string | undefined) ?? "Unknown",
    teamId: best.teamId,
    // One decimal place is plenty of precision for a human-facing stat.
    seconds: Math.round(best.seconds * 10) / 10,
  };
}

/**
 * The full end-of-game recap — GET /rooms/:roomId/results. Null only if
 * the room itself doesn't exist (or was cancelled); meaningful any time
 * otherwise, but only really intended to be shown once status is
 * "completed", since every count here is a running total up to now.
 */
export async function getGameSummary(roomId: RoomId): Promise<GameSummaryProjection | null> {
  const room = await collections.rooms().findOne({ roomId, status: { $ne: "cancelled" } });
  if (!room) return null;

  const players = await collections.players().find({ roomId }).sort({ joinedAt: 1 }).toArray();
  const [acceptedByPlayer, propsByPlayer] = await Promise.all([
    countAcceptedPromptsByClueGiver(roomId),
    countPropsReceivedByPlayer(roomId),
  ]);

  const standings: PlayerStanding[] = players
    // A player who joined without ever picking a team (e.g. mid-game)
    // doesn't fit a team-scoped standings/MVP view.
    .filter((p) => p.teamId != null)
    .map((p) => {
      const playerId = p.playerId as string;
      const acceptedPrompts = acceptedByPlayer.get(playerId) ?? 0;
      const propsReceived = propsByPlayer.get(playerId) ?? 0;
      return {
        playerId,
        displayName: p.displayName as string,
        teamId: p.teamId as TeamId,
        acceptedPrompts,
        propsReceived,
        points: acceptedPrompts * ACCEPTED_PROMPT_POINTS + propsReceived * PROPS_RECEIVED_POINTS,
      };
    })
    .sort((a, b) => b.points - a.points);

  const scores = (room.scores as Scores | undefined) ?? { "team-1": 0, "team-2": 0 };
  const winningTeamId: TeamId | null =
    scores["team-1"] === scores["team-2"] ? null : scores["team-1"] > scores["team-2"] ? "team-1" : "team-2";

  // On a tie there's no winning team to restrict the MVP search to — the
  // highest scorer overall is the closest sensible fallback.
  const mvpPool = winningTeamId ? standings.filter((s) => s.teamId === winningTeamId) : standings;
  const mvp = mvpPool.length > 0 ? mvpPool[0] : null;

  const [funniestPrompt, mostDislikedPrompt] = await Promise.all([
    getTopReactedPrompt(roomId, "😂"),
    getTopReactedPrompt(roomId, "👎"),
  ]);
  const fastestStart = await getFastestStart(roomId);

  return { roomId, scores, winningTeamId, mvp, standings, funniestPrompt, mostDislikedPrompt, fastestStart };
}

async function appendEvent(roomId: RoomId, type: string, payload: unknown): Promise<void> {
  await collections.events().insertOne({ roomId, type, payload, at: new Date() });
}
