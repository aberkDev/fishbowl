import type { FastifyInstance } from "fastify";
import {
  errorResponseSchema,
  roomIdParamsSchema,
  submitPromptBodySchema,
  submitPromptResponseSchema,
} from "../schemas/rooms.js";
import { submitPrompt } from "../rooms/roomService.js";
import { broadcastRoomState } from "../ws/gameSocket.js";

/**
 * Prompt submission. Open to any joined player (no host auth required) —
 * identified by playerId, which is only meaningful within the room they
 * joined. A successful submission also pushes the updated roster (with
 * the player's new prompt count) to every socket watching the room, so
 * the host's TV and every other phone see the count change live without
 * polling.
 */
export async function promptRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/rooms/:roomId/prompts",
    {
      schema: {
        description: "Submit a prompt into a room's shared pool (up to 3 per player).",
        tags: ["prompts"],
        params: roomIdParamsSchema,
        body: submitPromptBodySchema,
        response: {
          201: submitPromptResponseSchema,
          400: errorResponseSchema,
          409: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const { roomId } = request.params as { roomId: string };
      const { playerId, text } = request.body as { playerId: string; text: string };

      const result = await submitPrompt(roomId, playerId, text);
      if (!result.ok) {
        if (result.reason === "no-such-player") {
          reply.code(400).send({ error: "no such player in this room" });
        } else {
          reply.code(409).send({ error: "already submitted the maximum number of prompts" });
        }
        return;
      }

      await broadcastRoomState(roomId);
      reply.code(201).send({ promptId: result.promptId });
    },
  );
}
