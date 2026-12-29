import type { FastifyInstance } from "fastify";
import type { WebSocket as Socket } from "ws";
import type { ClientToServerMessage, ServerToClientMessage } from "../../../shared/contracts/wsMessages.js";
import { addPlayer, getRoomState, setPlayerTeam } from "../rooms/roomService.js";

/**
 * Realtime channel: one room per socket group, broadcasting live state and
 * relaying in-turn actions. See shared/contracts/wsMessages.ts for the
 * message contract.
 *
 * `join-room`/`join-team` are real (persisted via rooms/roomService.ts,
 * broadcast to every socket currently in that room). The in-game turn
 * messages are still NOT_IMPLEMENTED — the actual round-by-round game
 * hasn't been built yet.
 *
 * The room->sockets registry below is in-memory and per-process by
 * design: it's connection state (you can't persist an open socket to
 * Mongo), rebuilt as clients reconnect if the process restarts — the
 * durable roster itself lives in Mongo via roomService, not here.
 */
const roomSockets = new Map<string, Set<Socket>>();

export async function gameSocketRoutes(app: FastifyInstance): Promise<void> {
  app.get("/ws/rooms/:roomId", { websocket: true }, (socket: Socket, req) => {
    const { roomId } = req.params as { roomId: string };

    // Every socket that opens this URL watches the room's broadcasts —
    // that covers the host's TV screen too, which never sends its own
    // join-room (it isn't a player and shouldn't show up in the roster).
    // If the room already exists, it gets the current roster immediately
    // rather than waiting for the next change.
    joinRoom(roomId, socket);
    getRoomState(roomId)
      .then((state) => {
        if (state) send(socket, { type: "room-state", roomId, state });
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
    default:
      send(socket, { type: "error", message: `NOT_IMPLEMENTED: ${message.type}` });
  }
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

  const sockets = roomSockets.get(roomId);
  if (!sockets) return;

  for (const socket of sockets) {
    send(socket, { type: "room-state", roomId, state });
  }
}

function send(socket: Socket, message: ServerToClientMessage): void {
  socket.send(JSON.stringify(message));
}
