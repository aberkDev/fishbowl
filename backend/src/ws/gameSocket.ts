import type { FastifyInstance } from "fastify";
import type { WebSocket as Socket } from "ws";
import type { ClientToServerMessage, PromptReaction, PromptReactionCounts, ServerToClientMessage } from "../../../shared/contracts/wsMessages.js";
import { PROMPT_REACTIONS } from "../../../shared/contracts/wsMessages.js";
import { addPlayer, getRoomState, removePlayer, setPlayerTeam, startGame } from "../rooms/roomService.js";
import { handleTimeout, resolvePrompt, startTurn } from "../rooms/gameEngine.js";

/**
 * Realtime channel: one room per socket group, broadcasting live state and
 * relaying in-turn actions. See shared/contracts/wsMessages.ts for the
 * message contract.
 *
 * The room->sockets registry below is in-memory and per-process by
 * design: it's connection state (you can't persist an open socket to
 * Mongo), rebuilt as clients reconnect if the process restarts — the
 * durable roster and round/turn state itself lives in Mongo via
 * roomService/gameEngine, not here. The per-turn wall-clock timers below
 * are the one piece of real game state that *does* only live here
 * in-memory (you can't persist a running setTimeout) — a backend restart
 * mid-turn would need a client to nudge things along again; that's a
 * known gap, not attempted here.
 */
const roomSockets = new Map<string, Set<Socket>>();
const turnTimers = new Map<string, NodeJS.Timeout>();
/**
 * promptId -> that prompt's live reaction tally. In-memory and
 * per-process, same caveat as roomSockets/turnTimers above — these
 * counts are a live crowd-reaction cue, not durable game state, so
 * there's nothing to rebuild after a restart. Keyed by promptId alone
 * (not also by roomId) since promptIds are already globally unique.
 */
const promptReactionCounts = new Map<string, PromptReactionCounts>();

function emptyReactionCounts(): PromptReactionCounts {
  return Object.fromEntries(PROMPT_REACTIONS.map((reaction) => [reaction, 0])) as PromptReactionCounts;
}

export async function gameSocketRoutes(app: FastifyInstance): Promise<void> {
  app.get("/ws/rooms/:roomId", { websocket: true }, (socket: Socket, req) => {
    const { roomId } = req.params as { roomId: string };

    // Every socket that opens this URL watches the room's broadcasts —
    // that covers the host's TV screen too, which never sends its own
    // join-room (it isn't a player and shouldn't show up in the roster).
    // If the room already exists, it gets the current roster immediately
    // rather than waiting for the next change.
    // A missing/cancelled room gets an explicit error right away — this is
    // what lets a reconnecting client (e.g. a phone restoring a session
    // after a refresh) tell "still a real room" apart from "gone" without
    // guessing from a timeout.
    joinRoom(roomId, socket);
    getRoomState(roomId)
      .then((state) => {
        if (state) send(socket, { type: "room-state", roomId, state });
        else send(socket, { type: "error", message: "no such room" });
      })
      .catch((err) => app.log.error(err));

    socket.on("close", () => {
      roomSockets.get(roomId)?.delete(socket);
    });

    socket.on("message", (raw: Buffer) => {
      let message: ClientToServerMessage;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        send(socket, { type: "error", message: "invalid JSON" });
        return;
      }

      handleMessage(roomId, socket, message).catch((err) => {
        app.log.error(err);
        send(socket, { type: "error", message: "internal error" });
      });
    });
  });
}

async function handleMessage(roomId: string, socket: Socket, message: ClientToServerMessage): Promise<void> {
  switch (message.type) {
    case "join-room": {
      const playerId = await addPlayer(roomId, message.displayName);
      if (!playerId) {
        send(socket, { type: "error", message: "no such room" });
        return;
      }
      send(socket, { type: "joined", roomId, playerId });
      await broadcastRoomState(roomId);
      return;
    }
    case "join-team": {
      const ok = await setPlayerTeam(roomId, message.playerId, message.teamId);
      if (!ok) {
        send(socket, { type: "error", message: "no such player in this room" });
        return;
      }
      await broadcastRoomState(roomId);
      return;
    }
    case "leave-room": {
      const ok = await removePlayer(roomId, message.playerId);
      if (!ok) {
        send(socket, { type: "error", message: "no such player in this room" });
        return;
      }
      await broadcastRoomState(roomId);
      return;
    }
    case "start-game": {
      const result = await startGame(roomId, message.playerId);
      if (result === "no-such-room") {
        send(socket, { type: "error", message: "no such room" });
        return;
      }
      if (result === "not-first-player") {
        send(socket, { type: "error", message: "only the first player to join can start the game" });
        return;
      }
      if (result === "teams-incomplete") {
        send(socket, { type: "error", message: "both teams need at least one player before starting" });
        return;
      }
      await broadcastRoomState(roomId);
      return;
    }
    case "start-turn": {
      const result = await startTurn(roomId, message.playerId);
      if (!result.ok) {
        send(socket, { type: "error", message: startTurnErrorMessage(result.reason) });
        return;
      }

      // The prompt text goes out only to the clue-giver's own socket —
      // the one that just asked to start this turn.
      send(socket, { type: "your-prompt", roomId, turnId: result.turnId, promptId: result.promptId, text: result.promptText });

      await broadcastAll(roomId, {
        type: "turn-started",
        roomId,
        turnId: result.turnId,
        round: result.round,
        teamId: result.teamId,
        clueGiverPlayerId: result.clueGiverPlayerId,
        endsAt: result.endsAt.toISOString(),
        secondsAllotted: result.secondsAllotted,
      });
      scheduleTurnTimer(roomId, result.turnId, result.secondsAllotted);
      await broadcastRoomState(roomId);
      return;
    }
    case "mark-correct":
    case "mark-skip": {
      const outcome = message.type === "mark-correct" ? "correct" : "skipped";
      const result = await resolvePrompt(roomId, message.playerId, message.turnId, outcome);
      if (!result.ok) {
        send(socket, { type: "error", message: resolveErrorMessage(result.reason) });
        return;
      }

      await broadcastAll(roomId, {
        type: "prompt-resolved",
        roomId,
        turnId: message.turnId,
        promptId: result.promptId,
        outcome: result.outcome,
        text: result.outcome === "correct" ? result.promptText : undefined,
      });

      if (result.nextPrompt) {
        send(socket, { type: "your-prompt", roomId, turnId: message.turnId, promptId: result.nextPrompt.promptId, text: result.nextPrompt.text });
      }

      if (result.roundEnded !== null) {
        clearTurnTimer(message.turnId);
        await broadcastAll(roomId, { type: "turn-ended", roomId, turnId: message.turnId, reason: "round-complete" });
        await broadcastAll(roomId, { type: "round-ended", roomId, round: result.roundEnded });
        if (result.gameEnded) {
          await broadcastAll(roomId, { type: "game-ended", roomId });
        }
      }

      await broadcastRoomState(roomId);
      return;
    }
    case "give-props": {
      // A lightweight crowd-reaction, not game state — no turn, no score,
      // not even tied to who's sending it. Just confirm the target is
      // actually a player in this room, then broadcast; the host screen
      // does the rest (floods that tile with an applaud animation).
      const state = await getRoomState(roomId);
      if (!state) {
        send(socket, { type: "error", message: "no such room" });
        return;
      }
      const target = state.players.find((p) => p.playerId === message.playerId);
      if (!target) {
        send(socket, { type: "error", message: "no such player in this room" });
        return;
      }
      await broadcastAll(roomId, { type: "props-given", roomId, playerId: message.playerId });
      return;
    }
    case "react-to-prompt": {
      // Same lightweight, uncapped, anonymous shape as give-props — just
      // confirm the room's real, then broadcast the updated tally. Not
      // tied to a turn or whether that promptId is still "live" in any
      // way; a stray reaction to an already-stale promptId is harmless.
      const state = await getRoomState(roomId);
      if (!state) {
        send(socket, { type: "error", message: "no such room" });
        return;
      }
      const counts = incrementPromptReaction(message.promptId, message.reaction);
      await broadcastAll(roomId, { type: "prompt-reaction-updated", roomId, promptId: message.promptId, counts });
      return;
    }
    case "status-check": {
      // A ping, not a broadcast-worthy action — answered only to the
      // socket that asked, with the exact same counter room-state
      // embeds as latestEventNumber, so the two stay comparable.
      const state = await getRoomState(roomId);
      if (!state) {
        send(socket, { type: "error", message: "no such room" });
        return;
      }
      send(socket, { type: "status-check-result", roomId, latestEventNumber: state.latestEventNumber ?? 0 });
      return;
    }
    default: {
      // Every real ClientToServerMessage variant is handled above; this is
      // just a defensive net in case a future message type lands here
      // before its handler does.
      const unexpected = message as { type?: string };
      send(socket, { type: "error", message: `NOT_IMPLEMENTED: ${unexpected.type ?? "unknown"}` });
    }
  }
}

function startTurnErrorMessage(reason: "no-active-turn" | "not-your-turn" | "already-started"): string {
  switch (reason) {
    case "no-active-turn":
      return "there's no turn waiting to start";
    case "not-your-turn":
      return "it's not your turn";
    case "already-started":
      return "that turn has already started";
  }
}

function resolveErrorMessage(
  reason: "no-active-turn" | "not-your-turn" | "not-started" | "no-current-prompt" | "no-skips-left",
): string {
  switch (reason) {
    case "no-active-turn":
      return "there's no active turn";
    case "not-your-turn":
      return "it's not your turn";
    case "not-started":
      return "that turn hasn't started yet";
    case "no-current-prompt":
      return "no current prompt to resolve";
    case "no-skips-left":
      return "no skips left this turn";
  }
}

/** The real delay before a turn's timer fires — shrinkable in tests via TURN_TIMER_TEST_MS so a test doesn't have to wait out a real 45-second turn. Production always uses the turn's actual allotted seconds. */
function turnTimerDelayMs(secondsAllotted: number): number {
  const override = process.env.TURN_TIMER_TEST_MS;
  return override ? Number(override) : secondsAllotted * 1000;
}

function scheduleTurnTimer(roomId: string, turnId: string, secondsAllotted: number): void {
  clearTurnTimer(turnId);
  const timer = setTimeout(() => {
    turnTimers.delete(turnId);
    onTurnTimeout(roomId, turnId).catch((err) => console.error("turn timeout handling failed", err));
  }, turnTimerDelayMs(secondsAllotted));
  turnTimers.set(turnId, timer);
}

function clearTurnTimer(turnId: string): void {
  const existing = turnTimers.get(turnId);
  if (existing) {
    clearTimeout(existing);
    turnTimers.delete(turnId);
  }
}

function incrementPromptReaction(promptId: string, reaction: PromptReaction): PromptReactionCounts {
  const counts = promptReactionCounts.get(promptId) ?? emptyReactionCounts();
  counts[reaction] += 1;
  promptReactionCounts.set(promptId, counts);
  return counts;
}

async function onTurnTimeout(roomId: string, turnId: string): Promise<void> {
  const result = await handleTimeout(roomId, turnId);
  if (result.stale) return; // this turn already ended some other way before its clock ran out

  await broadcastAll(roomId, { type: "turn-ended", roomId, turnId, reason: "timeout" });
  await broadcastRoomState(roomId);
}

function joinRoom(roomId: string, socket: Socket): void {
  let sockets = roomSockets.get(roomId);
  if (!sockets) {
    sockets = new Set();
    roomSockets.set(roomId, sockets);
  }
  sockets.add(socket);
}

/**
 * Exported so REST routes that change room state (e.g. prompt submission)
 * can push the update to every connected socket too, not just the
 * join-room/join-team paths that originate on this channel.
 */
export async function broadcastRoomState(roomId: string): Promise<void> {
  const state = await getRoomState(roomId);
  if (!state) return;

  await broadcastAll(roomId, { type: "room-state", roomId, state });
}

async function broadcastAll(roomId: string, message: ServerToClientMessage): Promise<void> {
  const sockets = roomSockets.get(roomId);
  if (!sockets) return;

  for (const socket of sockets) {
    send(socket, message);
  }
}

/** The host cancelling a room kicks every connected client out at once, then drops the registry entry — nobody should linger in a cancelled room. */
export function broadcastRoomCancelled(roomId: string): void {
  const sockets = roomSockets.get(roomId);
  if (!sockets) return;

  for (const socket of sockets) {
    send(socket, { type: "room-cancelled", roomId });
  }
  roomSockets.delete(roomId);
}

function send(socket: Socket, message: ServerToClientMessage): void {
  socket.send(JSON.stringify(message));
}
