import type { FastifyInstance } from "fastify";
import type { ClientToServerMessage, ServerToClientMessage } from "../../../shared/contracts/wsMessages.js";

/**
 * Realtime channel: one room per socket group, broadcasting live state and
 * relaying in-turn actions. See shared/contracts/wsMessages.ts for the
 * message contract. NOT_IMPLEMENTED beyond the connection handshake —
 * every message currently gets an "error" reply naming it unimplemented.
 */
export async function gameSocketRoutes(app: FastifyInstance): Promise<void> {
  app.get("/ws/rooms/:roomId", { websocket: true }, (socket) => {
    socket.on("message", (raw: Buffer) => {
      let message: ClientToServerMessage;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        send(socket, { type: "error", message: "invalid JSON" });
        return;
      }

      send(socket, {
        type: "error",
        message: `NOT_IMPLEMENTED: ${message.type}`,
      });
    });
  });
}

function send(socket: { send: (data: string) => void }, message: ServerToClientMessage): void {
  socket.send(JSON.stringify(message));
}
