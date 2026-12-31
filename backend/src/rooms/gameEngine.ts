import { collections } from "../db/mongo.js";
import { generateId } from "./ids.js";
import { SKIPS_PER_TURN, TURN_SECONDS, type RoundOrdinal, type TeamId } from "../../../shared/contracts/wsMessages.js";

/**
 * Round-by-round, turn-by-turn play: round 1 (taboo), round 2 (charades),
 * round 3 (one-word) all draw from the SAME set of submitted prompts,
 * reshuffled fresh at the start of each round, and again at the start of
 * every individual turn within it (see startTurn) — nothing repeats
 * within a round (a correct guess removes it for the rest of that round;
 * a skip only requeues it at the back, same as a timeout interrupting
 * someone mid-prompt does — see handleTimeout), but every prompt is back
 * in play again next round.
 *
 * Teams alternate every turn; each team has its own rotation pointer
 * (`team1NextIndex`/`team2NextIndex` on the room doc) so a team's players
 * go in order and nobody goes twice before their teammates have. A round
 * always ends mid-turn (the moment its last prompt is correctly guessed
 * — there's no other way for a round to run out), so whoever was
 * clue-giving carries their remaining seconds into the next round as its
 * forced first turn, same team, same player — see `endRound` below.
 *
 * All of this lives in Mongo (`rounds`/`turns` collections, plus a few
 * pointer fields on the room doc) rather than in memory, so it survives
 * a backend restart. Scheduling the real wall-clock timer that fires
 * when a turn's time runs out is ws/gameSocket.ts's job, not this
 * module's — this module only computes state transitions and leaves
 * actually waiting for time to pass to the caller.
 */

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function appendEvent(roomId: string, type: string, payload: unknown): Promise<void> {
  await collections.events().insertOne({ roomId, type, payload, at: new Date() });
}

async function pickPlayerForTeam(roomId: string, teamId: TeamId, index: number): Promise<string | null> {
  const players = await collections.players().find({ roomId, teamId }).sort({ joinedAt: 1 }).toArray();
  if (players.length === 0) return null;
  return players[index % players.length].playerId as string;
}

interface ForcedFirstTurn {
  playerId: string;
  teamId: TeamId;
  secondsAllotted: number;
}

/** Opens a turn that isn't started yet (startedAt/endsAt/currentPromptId all null) — the clue-giver still has to tap "Start". Returns the new turnId. */
async function openTurn(
  roomId: string,
  round: RoundOrdinal,
  teamId: TeamId,
  clueGiverPlayerId: string,
  secondsAllotted: number,
): Promise<string> {
  const turnId = generateId();
  await collections.turns().insertOne({
    turnId,
    roomId,
    round,
    teamId,
    clueGiverPlayerId,
    currentPromptId: null,
    skipsRemaining: SKIPS_PER_TURN,
    secondsAllotted,
    // Distinct from startedAt: this is when the turn became theirs to
    // start (the moment it's opened, same instant "up now" starts
    // showing their name), not when they actually tapped it — the gap
    // between the two is what the end-of-game summary's "fastest to
    // start" recognition measures.
    createdAt: new Date(),
    startedAt: null,
    endsAt: null,
    endedAt: null,
    endReason: null,
  });
  await collections.rooms().updateOne({ roomId }, { $set: { activeTurnId: turnId, currentRound: round } });
  return turnId;
}

/**
 * Builds a fresh shuffled queue of every prompt submitted in the room and
 * opens that round's first (not-yet-started) turn. Round 1 always starts
 * fresh (team-1's first player by joinedAt, a full TURN_SECONDS turn);
 * rounds 2/3 are always a forced continuation of whoever's turn it was
 * when the previous round's queue ran out.
 */
export async function beginRound(roomId: string, round: RoundOrdinal, forcedFirstTurn?: ForcedFirstTurn): Promise<void> {
  const promptDocs = await collections.prompts().find({ roomId }).toArray();
  const queue = shuffled(promptDocs.map((p) => p.promptId as string));

  await collections.rounds().insertOne({ roomId, round, queue, startedAt: new Date(), endedAt: null });
  await appendEvent(roomId, "round-started", { round, promptCount: queue.length });

  if (queue.length === 0) {
    // Nobody submitted anything to play this round with — resolve it
    // immediately rather than leaving the room waiting on a turn that
    // can never start.
    await endRound(roomId, round, null);
    return;
  }

  let turnInfo = forcedFirstTurn;
  if (!turnInfo) {
    const teamId: TeamId = "team-1";
    await collections.rooms().updateOne({ roomId }, { $set: { activeTeamId: teamId, team1NextIndex: 0 } });
    const clueGiverPlayerId = await pickPlayerForTeam(roomId, teamId, 0);
    turnInfo = { teamId, playerId: clueGiverPlayerId ?? "", secondsAllotted: TURN_SECONDS };
  }

  await openTurn(roomId, round, turnInfo.teamId, turnInfo.playerId, turnInfo.secondsAllotted);
}

/** round 3 ending always ends the game; rounds 1/2 ending always carry the current clue-giver's remaining time into the next round. Returns true if that was the game-ending round. */
async function endRound(roomId: string, round: RoundOrdinal, carryover: ForcedFirstTurn | null): Promise<boolean> {
  await collections.rounds().updateOne({ roomId, round, endedAt: null }, { $set: { endedAt: new Date() } });
  await appendEvent(roomId, "round-ended", { round });

  if (round === 3) {
    await collections.rooms().updateOne({ roomId }, { $set: { status: "completed", activeTurnId: null } });
    await appendEvent(roomId, "game-ended", {});
    return true;
  }

  const nextRound = (round + 1) as RoundOrdinal;
  await beginRound(roomId, nextRound, carryover ?? undefined);
  return false;
}

export type StartTurnResult =
  | {
      ok: true;
      turnId: string;
      round: RoundOrdinal;
      teamId: TeamId;
      clueGiverPlayerId: string;
      endsAt: Date;
      secondsAllotted: number;
      promptId: string;
      promptText: string;
    }
  | { ok: false; reason: "no-active-turn" | "not-your-turn" | "already-started" };

/** Only the designated clue-giver may start their own (not-yet-started) turn. Draws the first random prompt and starts the clock. */
export async function startTurn(roomId: string, playerId: string): Promise<StartTurnResult> {
  const room = await collections.rooms().findOne({ roomId });
  if (!room?.activeTurnId) return { ok: false, reason: "no-active-turn" };

  const turn = await collections.turns().findOne({ turnId: room.activeTurnId as string });
  if (!turn) return { ok: false, reason: "no-active-turn" };
  if (turn.clueGiverPlayerId !== playerId) return { ok: false, reason: "not-your-turn" };
  if (turn.startedAt) return { ok: false, reason: "already-started" };

  const round = turn.round as RoundOrdinal;
  const roundDoc = await collections.rounds().findOne({ roomId, round, endedAt: null });
  // Re-shuffled fresh at the start of every turn, not just once per round —
  // so which not-yet-accepted prompt comes up next never settles into a
  // predictable order (e.g. a skipped/requeued prompt always landing at
  // the back), while nothing is added, dropped, or duplicated.
  const queue: string[] = shuffled((roundDoc?.queue as string[] | undefined) ?? []);
  if (queue.length === 0) return { ok: false, reason: "no-active-turn" }; // beginRound already guards against this in practice

  const promptId = queue[0];
  await collections.rounds().updateOne({ roomId, round, endedAt: null }, { $set: { queue: queue.slice(1) } });

  const startedAt = new Date();
  const endsAt = new Date(startedAt.getTime() + (turn.secondsAllotted as number) * 1000);
  await collections
    .turns()
    .updateOne({ turnId: turn.turnId as string }, { $set: { startedAt, endsAt, currentPromptId: promptId } });
  await appendEvent(roomId, "turn-started", { turnId: turn.turnId, round, teamId: turn.teamId, clueGiverPlayerId: playerId });

  const promptDoc = await collections.prompts().findOne({ roomId, promptId });
  return {
    ok: true,
    turnId: turn.turnId as string,
    round,
    teamId: turn.teamId as TeamId,
    clueGiverPlayerId: playerId,
    endsAt,
    secondsAllotted: turn.secondsAllotted as number,
    promptId,
    promptText: (promptDoc?.text as string | undefined) ?? "",
  };
}

export type SkipWaitingTurnResult =
  | { ok: false; reason: "no-active-turn" | "already-started" }
  | { ok: true; round: RoundOrdinal; teamId: TeamId; clueGiverPlayerId: string; turnId: string };

/**
 * Host-only escape hatch for a designated clue-giver who isn't actually
 * available right now (stepped away, handed the phone off, etc.) and
 * never taps "Start": hands off straight to the next player on the
 * SAME team. Deliberately different from a timeout (handleTimeout
 * below), which always hands off to the OTHER team — this is "this
 * person can't go", not "this team's turn is over". Only valid before
 * the turn's actually started; once it has, this isn't the right tool
 * (see resolvePrompt's "skipped" outcome, which skips the current
 * *prompt*, not the player).
 */
export async function skipWaitingTurn(roomId: string): Promise<SkipWaitingTurnResult> {
  const room = await collections.rooms().findOne({ roomId });
  if (!room?.activeTurnId) return { ok: false, reason: "no-active-turn" };

  const turn = await collections.turns().findOne({ turnId: room.activeTurnId as string });
  if (!turn) return { ok: false, reason: "no-active-turn" };
  if (turn.startedAt) return { ok: false, reason: "already-started" };

  await collections
    .turns()
    .updateOne({ turnId: turn.turnId as string }, { $set: { endedAt: new Date(), endReason: "skipped-by-host" } });
  await appendEvent(roomId, "turn-ended", { turnId: turn.turnId, reason: "skipped-by-host" });

  const round = turn.round as RoundOrdinal;
  const teamId = turn.teamId as TeamId;
  const field = teamId === "team-1" ? "team1NextIndex" : "team2NextIndex";
  const teamPlayers = await collections.players().find({ roomId, teamId }).toArray();
  const currentIndex = (room[field] as number | undefined) ?? 0;
  // No one else on the team to hand off to — reopens for the same
  // (only) player rather than leaving the turn stuck with nobody on it.
  const nextIndex = teamPlayers.length > 0 ? (currentIndex + 1) % teamPlayers.length : 0;
  await collections.rooms().updateOne({ roomId }, { $set: { [field]: nextIndex } });

  const clueGiverPlayerId = (await pickPlayerForTeam(roomId, teamId, nextIndex)) ?? "";
  const turnId = await openTurn(roomId, round, teamId, clueGiverPlayerId, TURN_SECONDS);

  return { ok: true, round, teamId, clueGiverPlayerId, turnId };
}

export type ResolveOutcome = "correct" | "skipped";

export type ResolveResult =
  | {
      ok: true;
      promptId: string;
      promptText: string;
      outcome: ResolveOutcome;
      teamId: TeamId;
      round: RoundOrdinal;
      /** null if the round just ended on this resolution — there's nothing next to show. */
      nextPrompt: { promptId: string; text: string } | null;
      /** Set to the round number if this resolution emptied that round's queue. */
      roundEnded: RoundOrdinal | null;
      gameEnded: boolean;
    }
  | {
      ok: false;
      reason: "no-active-turn" | "not-your-turn" | "not-started" | "no-current-prompt" | "no-skips-left";
    };

/** The clue-giver marks their current prompt correct or skipped. A correct guess that empties the round's queue ends the round immediately, mid-turn — see module doc. */
export async function resolvePrompt(
  roomId: string,
  playerId: string,
  turnId: string,
  outcome: ResolveOutcome,
): Promise<ResolveResult> {
  const room = await collections.rooms().findOne({ roomId });
  if (!room?.activeTurnId || room.activeTurnId !== turnId) return { ok: false, reason: "no-active-turn" };

  const turnBefore = await collections.turns().findOne({ turnId });
  if (!turnBefore) return { ok: false, reason: "no-active-turn" };
  if (turnBefore.clueGiverPlayerId !== playerId) return { ok: false, reason: "not-your-turn" };
  if (!turnBefore.startedAt) return { ok: false, reason: "not-started" };
  if (outcome === "skipped" && (turnBefore.skipsRemaining as number) <= 0) return { ok: false, reason: "no-skips-left" };

  // Atomically "claim" whichever prompt is dealt right now, clearing it
  // in the same write — so two mark-correct/mark-skip calls racing for
  // this turn (an impatient double-tap landing before the first tap's
  // own response has visibly changed anything, say) can't both resolve
  // the same dealt prompt. A plain read-then-later-write (what this
  // used to be) lets both calls read the same currentPromptId before
  // either's write lands, each independently scoring it, appending its
  // own "prompt-correct"/"prompt-skipped" event, and popping its own
  // "next" prompt off the queue — a real production bug: the same
  // accepted prompt showing up more than once in the round's accepted
  // list, extra points for one real guess, and prompts consumed from
  // the queue faster than they were actually resolved. The loser of this
  // claim instead sees currentPromptId already cleared and is rejected
  // with "no-current-prompt", same as if there were genuinely nothing to
  // resolve.
  const claimed = await collections
    .turns()
    .findOneAndUpdate({ turnId, currentPromptId: { $ne: null } }, { $set: { currentPromptId: null } }, { returnDocument: "before" });
  if (!claimed?.currentPromptId) return { ok: false, reason: "no-current-prompt" };

  const round = claimed.round as RoundOrdinal;
  const teamId = claimed.teamId as TeamId;
  const promptId = claimed.currentPromptId as string;
  const promptDoc = await collections.prompts().findOne({ roomId, promptId });
  const promptText = (promptDoc?.text as string | undefined) ?? "";

  const roundDoc = await collections.rounds().findOne({ roomId, round, endedAt: null });
  const queue: string[] = [...((roundDoc?.queue as string[] | undefined) ?? [])];

  if (outcome === "correct") {
    await collections.rooms().updateOne({ roomId }, { $inc: { [`scores.${teamId}`]: 1 } });
    // playerId here is always the turn's own clue-giver (checked above),
    // never the prompt's author — this is what the summary's per-player
    // "acceptedPrompts" count is grouped by. `round` lets
    // getAcceptedPromptsForRound (roomService.ts) query this round's
    // accepted prompts directly, without joining through `turns`.
    await appendEvent(roomId, "prompt-correct", { turnId, promptId, teamId, clueGiverPlayerId: playerId, round });
  } else {
    queue.push(promptId); // requeued at the back — not immediately redrawable
    await collections.turns().updateOne({ turnId }, { $inc: { skipsRemaining: -1 } });
    await appendEvent(roomId, "prompt-skipped", { turnId, promptId });
  }

  if (queue.length === 0) {
    // currentPromptId is already null — the atomic claim above cleared it.
    await collections.turns().updateOne({ turnId }, { $set: { endedAt: new Date(), endReason: "round-complete" } });
    await appendEvent(roomId, "turn-ended", { turnId, reason: "round-complete" });

    const endsAt = claimed.endsAt as Date;
    const remainingSeconds = Math.max(0, Math.round((endsAt.getTime() - Date.now()) / 1000));
    const gameEnded = await endRound(roomId, round, { playerId, teamId, secondsAllotted: remainingSeconds });

    return { ok: true, promptId, promptText, outcome, teamId, round, nextPrompt: null, roundEnded: round, gameEnded };
  }

  const nextPromptId = queue[0];
  await collections.rounds().updateOne({ roomId, round, endedAt: null }, { $set: { queue: queue.slice(1) } });
  await collections.turns().updateOne({ turnId }, { $set: { currentPromptId: nextPromptId } });

  const nextPromptDoc = await collections.prompts().findOne({ roomId, promptId: nextPromptId });
  return {
    ok: true,
    promptId,
    promptText,
    outcome,
    teamId,
    round,
    nextPrompt: { promptId: nextPromptId, text: (nextPromptDoc?.text as string | undefined) ?? "" },
    roundEnded: null,
    gameEnded: false,
  };
}

export type TimeoutResult =
  | { stale: true }
  | { stale: false; round: RoundOrdinal; nextTeamId: TeamId; nextClueGiverPlayerId: string; nextTurnId: string };

/** Called once a turn's real wall-clock timer (scheduled by ws/gameSocket.ts) actually fires. Stale if that turn already ended some other way (e.g. its last prompt was guessed correctly right before the clock ran out) — the caller should just ignore a stale result. */
export async function handleTimeout(roomId: string, turnId: string): Promise<TimeoutResult> {
  const room = await collections.rooms().findOne({ roomId });
  if (!room?.activeTurnId || room.activeTurnId !== turnId) return { stale: true };

  const turn = await collections.turns().findOne({ turnId });
  if (!turn || turn.endedAt) return { stale: true };

  await collections.turns().updateOne({ turnId }, { $set: { endedAt: new Date(), endReason: "timeout" } });
  await appendEvent(roomId, "turn-ended", { turnId, reason: "timeout" });

  const round = turn.round as RoundOrdinal;

  // Whatever prompt was still "in hand" — dealt but neither correct nor
  // skipped — when the clock ran out goes back into the round's queue,
  // same as an explicit skip does, rather than being lost for the rest
  // of the round. Requeued at the back, same spot a skip lands it, so
  // it comes back around for whoever's up next instead of disappearing.
  const strandedPromptId = turn.currentPromptId as string | null;
  if (strandedPromptId) {
    const roundDoc = await collections.rounds().findOne({ roomId, round, endedAt: null });
    const queue: string[] = [...((roundDoc?.queue as string[] | undefined) ?? []), strandedPromptId];
    await collections.rounds().updateOne({ roomId, round, endedAt: null }, { $set: { queue } });
  }

  const finishedTeamId = turn.teamId as TeamId;
  const nextTeamId: TeamId = finishedTeamId === "team-1" ? "team-2" : "team-1";

  const finishedField = finishedTeamId === "team-1" ? "team1NextIndex" : "team2NextIndex";
  const finishedPlayers = await collections.players().find({ roomId, teamId: finishedTeamId }).toArray();
  if (finishedPlayers.length > 0) {
    const currentIndex = (room[finishedField] as number | undefined) ?? 0;
    await collections.rooms().updateOne({ roomId }, { $set: { [finishedField]: (currentIndex + 1) % finishedPlayers.length } });
  }

  const nextField = nextTeamId === "team-1" ? "team1NextIndex" : "team2NextIndex";
  const nextIndex = (room[nextField] as number | undefined) ?? 0;
  const nextClueGiverPlayerId = (await pickPlayerForTeam(roomId, nextTeamId, nextIndex)) ?? "";

  await collections.rooms().updateOne({ roomId }, { $set: { activeTeamId: nextTeamId } });
  const nextTurnId = await openTurn(roomId, round, nextTeamId, nextClueGiverPlayerId, TURN_SECONDS);

  return { stale: false, round, nextTeamId, nextClueGiverPlayerId, nextTurnId };
}
