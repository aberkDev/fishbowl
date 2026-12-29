import type { FastifyInstance } from "fastify";
import {
  createRoomBodySchema,
  createRoomResponseSchema,
  errorResponseSchema,
  joinCodeParamsSchema,
  roomByCodeResponseSchema,
} from "../schemas/rooms.js";
import { requireHostAuth } from "../auth/googleAuth.js";
import { createRoom, findRoomByJoinCode } from "../rooms/roomService.js";

/**
 * Room lifecycle REST endpoints. Creating/ending a room is host-only
 * (verified Google ID token, or the "auth-disabled" flag stub — see
 * auth/googleAuth.ts); joining the lobby itself happens over the
 * WebSocket channel (see ws/gameSocket.ts), not here — this route only
 * resolves the human-typed join code to the roomId a phone needs to open
 * that socket.
 */
export async function roomRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/rooms",
    {
      schema: {
        description: "Create a new game room. Host-only.",
        tags: ["rooms"],
        body: createRoomBodySchema,
        response: {
          201: createRoomResponseSchema,
          401: errorResponseSchema,
        },
        security: [{ googleIdToken: [] }],
      },
    },
    async (request, reply) => {
      const host = await requireHostAuth(request, reply);
      if (!host) return; // requireHostAuth already sent the 401

      const { hostDisplayName } = request.body as { hostDisplayName: string };
      const room = await createRoom(hostDisplayName);
      reply.code(201).send(room);
    },
  );

  app.get(
    "/rooms/by-code/:joinCode",
    {
      schema: {
        description: "Resolve a human-typed join code to a roomId, so a phone can open the WS channel.",
        tags: ["rooms"],
        params: joinCodeParamsSchema,
        response: {
          200: roomByCodeResponseSchema,
          404: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const { joinCode } = request.params as { joinCode: string };
      const room = await findRoomByJoinCode(joinCode);
      if (!room) {
        reply.code(404).send({ error: "no room with that join code" });
        return;
      }
      reply.send(room);
    },
  );

  app.get(
    "/rooms/:roomId/results",
    {
      schema: {
        description: "Fetch the final results/recap for a completed room.",
        tags: ["rooms"],
        response: {
          200: { type: "object" },
          501: errorResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      reply.code(501).send({ error: "NOT_IMPLEMENTED" });
    },
  );
}
