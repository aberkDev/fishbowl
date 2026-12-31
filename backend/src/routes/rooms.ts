import type { FastifyInstance } from "fastify";
import {
  adjustScoreBodySchema,
  adjustScoreResponseSchema,
  cancelRoomResponseSchema,
  createRoomBodySchema,
  createRoomResponseSchema,
  errorResponseSchema,
  gameSummaryResponseSchema,
  joinCodeParamsSchema,
  roomByCodeResponseSchema,
  roomIdParamsSchema,
  skipWaitingTurnResponseSchema,
} from "../schemas/rooms.js";
import { requireHostAuth } from "../auth/googleAuth.js";
import { adjustScore, cancelRoom, createRoom, findRoomByJoinCode, getGameSummary } from "../rooms/roomService.js";
import { skipWaitingTurn } from "../rooms/gameEngine.js";
import { broadcastRoomCancelled, broadcastRoomState } from "../ws/gameSocket.js";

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

  app.post(
    "/rooms/:roomId/cancel",
    {
      schema: {
        description: "Cancel a room (host-only) — kicks every connected client out immediately.",
        tags: ["rooms"],
        params: roomIdParamsSchema,
        response: {
          200: cancelRoomResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
        },
        security: [{ googleIdToken: [] }],
      },
    },
    async (request, reply) => {
      const host = await requireHostAuth(request, reply);
      if (!host) return; // requireHostAuth already sent the 401

      const { roomId } = request.params as { roomId: string };
      const cancelled = await cancelRoom(roomId);
      if (!cancelled) {
        reply.code(404).send({ error: "no such room" });
        return;
      }

      broadcastRoomCancelled(roomId);
      reply.send({ cancelled: true });
    },
  );

  app.post(
    "/rooms/:roomId/skip-waiting-turn",
    {
      schema: {
        description:
          "Host-only: skip a designated clue-giver who hasn't started their turn yet, handing off to the next player on the SAME team (not the other team — that's what a timeout does).",
        tags: ["rooms"],
        params: roomIdParamsSchema,
        response: {
          200: skipWaitingTurnResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
        },
        security: [{ googleIdToken: [] }],
      },
    },
    async (request, reply) => {
      const host = await requireHostAuth(request, reply);
      if (!host) return; // requireHostAuth already sent the 401

      const { roomId } = request.params as { roomId: string };
      const result = await skipWaitingTurn(roomId);
      if (!result.ok) {
        if (result.reason === "no-active-turn") {
          reply.code(404).send({ error: "no turn waiting to start in that room" });
        } else {
          reply.code(409).send({ error: "that turn has already started — too late to skip the player, not the prompt" });
        }
        return;
      }

      await broadcastRoomState(roomId);
      reply.send({ skipped: true, clueGiverPlayerId: result.clueGiverPlayerId });
    },
  );

  app.post(
    "/rooms/:roomId/adjust-score",
    {
      schema: {
        description:
          "Host-only: manually adjust a team's score by exactly +1 or -1 (a \"-1 Penalty\", or undoing one) — clamped so it never drops below zero. Only while the game is in progress, not the lobby or after it's completed.",
        tags: ["rooms"],
        params: roomIdParamsSchema,
        body: adjustScoreBodySchema,
        response: {
          200: adjustScoreResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
        },
        security: [{ googleIdToken: [] }],
      },
    },
    async (request, reply) => {
      const host = await requireHostAuth(request, reply);
      if (!host) return; // requireHostAuth already sent the 401

      const { roomId } = request.params as { roomId: string };
      const { teamId, delta } = request.body as { teamId: "team-1" | "team-2"; delta: 1 | -1 };
      const result = await adjustScore(roomId, teamId, delta);
      if (!result.ok) {
        if (result.reason === "no-such-room") {
          reply.code(404).send({ error: "no such room" });
        } else {
          reply.code(409).send({ error: "the game isn't in progress" });
        }
        return;
      }

      await broadcastRoomState(roomId);
      reply.send({ scores: result.scores });
    },
  );

  app.get(
    "/rooms/:roomId/results",
    {
      schema: {
        description:
          "The end-of-game recap: MVP, both teams' point rankings, the most-laughed-at and most-disliked submitted prompts (with who wrote them), and who started their turn fastest. Meaningful any time, but only really intended once the room's status is \"completed\".",
        tags: ["rooms"],
        params: roomIdParamsSchema,
        response: {
          200: gameSummaryResponseSchema,
          404: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const { roomId } = request.params as { roomId: string };
      const summary = await getGameSummary(roomId);
      if (!summary) {
        reply.code(404).send({ error: "no such room" });
        return;
      }
      reply.send(summary);
    },
  );
}
