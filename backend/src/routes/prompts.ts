import type { FastifyInstance } from "fastify";
import { submitPromptBodySchema, errorResponseSchema } from "../schemas/rooms.js";

/**
 * Prompt submission. Open to any joined player (no host auth required) —
 * identified by playerId, which is only meaningful within the room they
 * joined. NOT_IMPLEMENTED until the room/join flow exists.
 */
export async function promptRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/rooms/:roomId/prompts",
    {
      schema: {
        description: "Submit a prompt into a room's shared pool.",
        tags: ["prompts"],
        body: submitPromptBodySchema,
        response: {
          201: { type: "object", properties: { promptId: { type: "string" } } },
          501: errorResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      reply.code(501).send({ error: "NOT_IMPLEMENTED" });
    },
  );
}
