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

export const joinCodeParamsSchema = {
  type: "object",
  required: ["joinCode"],
  properties: {
    joinCode: { type: "string", minLength: 1, maxLength: 12 },
  },
} as const;

export const roomByCodeResponseSchema = {
  type: "object",
  properties: {
    roomId: { type: "string" },
  },
} as const;

export const roomIdParamsSchema = {
  type: "object",
  required: ["roomId"],
  properties: {
    roomId: { type: "string" },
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

export const submitPromptResponseSchema = {
  type: "object",
  properties: {
    promptId: { type: "string" },
  },
} as const;

export const cancelRoomResponseSchema = {
  type: "object",
  properties: {
    cancelled: { type: "boolean" },
  },
} as const;

export const skipWaitingTurnResponseSchema = {
  type: "object",
  properties: {
    skipped: { type: "boolean" },
    clueGiverPlayerId: { type: "string" },
  },
} as const;

export const adjustScoreBodySchema = {
  type: "object",
  required: ["teamId", "delta"],
  properties: {
    teamId: { type: "string", enum: ["team-1", "team-2"] },
    // Exactly one point at a time, either direction — a "-1 Penalty" or
    // undoing one with "+1" — never a bulk adjustment.
    delta: { type: "number", enum: [1, -1] },
  },
} as const;

export const adjustScoreResponseSchema = {
  type: "object",
  properties: {
    scores: {
      type: "object",
      properties: { "team-1": { type: "number" }, "team-2": { type: "number" } },
    },
  },
} as const;

export const errorResponseSchema = {
  type: "object",
  properties: {
    error: { type: "string" },
  },
} as const;

const playerStandingSchema = {
  type: "object",
  properties: {
    playerId: { type: "string" },
    displayName: { type: "string" },
    teamId: { type: "string", enum: ["team-1", "team-2"] },
    points: { type: "number" },
    acceptedPrompts: { type: "number" },
    propsReceived: { type: "number" },
  },
} as const;

const promptReactionCountsSchema = {
  type: "object",
  properties: {
    "😂": { type: "number" },
    "👍": { type: "number" },
    "👎": { type: "number" },
    "😍": { type: "number" },
    "😴": { type: "number" },
  },
} as const;

const promptHighlightSchema = {
  type: "object",
  properties: {
    promptId: { type: "string" },
    text: { type: "string" },
    authorPlayerId: { type: "string" },
    authorDisplayName: { type: "string" },
    reactionCounts: promptReactionCountsSchema,
  },
} as const;

export const gameSummaryResponseSchema = {
  type: "object",
  properties: {
    roomId: { type: "string" },
    scores: {
      type: "object",
      properties: { "team-1": { type: "number" }, "team-2": { type: "number" } },
    },
    winningTeamId: { type: ["string", "null"], enum: ["team-1", "team-2", null] },
    mvp: { anyOf: [playerStandingSchema, { type: "null" }] },
    standings: { type: "array", items: playerStandingSchema },
    funniestPrompt: { anyOf: [promptHighlightSchema, { type: "null" }] },
    mostDislikedPrompt: { anyOf: [promptHighlightSchema, { type: "null" }] },
    fastestStart: {
      anyOf: [
        {
          type: "object",
          properties: {
            playerId: { type: "string" },
            displayName: { type: "string" },
            teamId: { type: "string", enum: ["team-1", "team-2"] },
            seconds: { type: "number" },
          },
        },
        { type: "null" },
      ],
    },
  },
} as const;
