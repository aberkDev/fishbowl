/**
 * JSON Schemas for the rooms/prompts/results REST surface. These are
 * attached to Fastify routes and are what @fastify/swagger introspects to
 * generate the self-hosted OpenAPI docs — no hand-written spec, no drift.
 */

export const createRoomBodySchema = {
  type: "object",
  required: ["hostDisplayName"],
  properties: {
    hostDisplayName: { type: "string", minLength: 1, maxLength: 40 },
  },
} as const;

export const createRoomResponseSchema = {
  type: "object",
  properties: {
    roomId: { type: "string" },
    joinCode: { type: "string" },
  },
} as const;

export const submitPromptBodySchema = {
  type: "object",
  required: ["playerId", "text"],
  properties: {
    playerId: { type: "string" },
    text: { type: "string", minLength: 1, maxLength: 140 },
  },
} as const;

export const errorResponseSchema = {
  type: "object",
  properties: {
    error: { type: "string" },
  },
} as const;
