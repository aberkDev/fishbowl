import type { FastifyInstance } from "fastify";
import {
  createRoomBodySchema,
  createRoomResponseSchema,
  errorResponseSchema,
} from "../schemas/rooms.js";
import { requireHostAuth } from "../auth/googleAuth.js";

/**
 * Room lifecycle REST endpoints. Every handler starts as NOT_IMPLEMENTED —
 * contract first, logic later. Creating/ending a room is host-only
 * (verified Google ID token); joining is open to anyone with a join code
 * and happens over the WebSocket channel (see ws/gameSocket.ts), not here.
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
          501: errorResponseSchema,
        },
        security: [{ googleIdToken: [] }],
      },
    },
    async (request, reply) => {
      const host = await requireHostAuth(request, reply);
      if (!host) return; // requireHostAuth already sent the 401

      reply.code(501).send({ error: "NOT_IMPLEMENTED" });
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
