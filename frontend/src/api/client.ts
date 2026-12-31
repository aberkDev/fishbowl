import { defaultHttpBaseUrl } from "../lib/backendUrl";
import type { GameSummaryProjection, Scores, TeamId } from "../../../shared/contracts/wsMessages";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? defaultHttpBaseUrl();

export async function fetchHello(): Promise<{ message: string }> {
  const response = await fetch(`${API_BASE_URL}/hello`);
  if (!response.ok) throw new Error(`GET /hello failed: ${response.status}`);
  return response.json();
}

export interface CreatedRoom {
  roomId: string;
  joinCode: string;
}

/**
 * Host-only. `hostIdToken` is optional because host auth is currently
 * disabled server-side (the "auth-disabled" flag — see
 * backend/src/auth/googleAuth.ts) until a real Google OAuth client
 * exists; passing one still works once that's flipped back on.
 */
export async function createRoom(hostDisplayName: string, hostIdToken?: string): Promise<CreatedRoom> {
  const response = await fetch(`${API_BASE_URL}/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(hostIdToken ? { Authorization: `Bearer ${hostIdToken}` } : {}),
    },
    body: JSON.stringify({ hostDisplayName }),
  });
  if (!response.ok) throw new Error(`POST /rooms failed: ${response.status}`);
  return response.json();
}

/** Resolves a human-typed join code to the roomId a phone needs to open the WS channel. */
export async function resolveJoinCode(joinCode: string): Promise<{ roomId: string } | null> {
  const response = await fetch(`${API_BASE_URL}/rooms/by-code/${encodeURIComponent(joinCode)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GET /rooms/by-code failed: ${response.status}`);
  return response.json();
}

/** Host-only, same auth stance as createRoom — no token required while "auth-disabled" is on. */
export async function cancelRoom(roomId: string, hostIdToken?: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/rooms/${encodeURIComponent(roomId)}/cancel`, {
    method: "POST",
    headers: {
      ...(hostIdToken ? { Authorization: `Bearer ${hostIdToken}` } : {}),
    },
  });
  if (!response.ok) throw new Error(`POST /rooms/:roomId/cancel failed: ${response.status}`);
}

/**
 * Host-only. Skips a designated clue-giver who hasn't tapped "Start" yet,
 * handing off to the next player on the SAME team — not the other team,
 * which is what happens on a real timeout instead. The room-state
 * broadcast the backend sends after a successful skip is how every
 * other screen (including this one) finds out; this call's own return
 * value isn't otherwise used.
 */
export async function skipWaitingTurn(roomId: string, hostIdToken?: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/rooms/${encodeURIComponent(roomId)}/skip-waiting-turn`, {
    method: "POST",
    headers: {
      ...(hostIdToken ? { Authorization: `Bearer ${hostIdToken}` } : {}),
    },
  });
  if (!response.ok) throw new Error(`POST /rooms/:roomId/skip-waiting-turn failed: ${response.status}`);
}

/**
 * Host-only manual score correction — a "-1 Penalty", or undoing one with
 * "+1" — clamped server-side so a team's score never drops below zero.
 * Rejected with a 409 outside "in-progress" (nothing to correct in the
 * lobby, and the final score shouldn't move once the game's completed).
 * Same room-state-broadcast-is-the-source-of-truth pattern as
 * skipWaitingTurn — this call's own return value isn't otherwise used.
 */
export async function adjustScore(roomId: string, teamId: TeamId, delta: 1 | -1, hostIdToken?: string): Promise<{ scores: Scores }> {
  const response = await fetch(`${API_BASE_URL}/rooms/${encodeURIComponent(roomId)}/adjust-score`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(hostIdToken ? { Authorization: `Bearer ${hostIdToken}` } : {}),
    },
    body: JSON.stringify({ teamId, delta }),
  });
  if (!response.ok) throw new Error(`POST /rooms/:roomId/adjust-score failed: ${response.status}`);
  return response.json();
}

export type SubmitPromptResult =
  | { ok: true; promptId: string }
  | { ok: false; reason: "no-such-player" | "limit-reached" | "unknown" };

/** Up to 3 prompts per player — the backend enforces the limit (409) regardless of what the UI allows. */
export async function submitPrompt(roomId: string, playerId: string, text: string): Promise<SubmitPromptResult> {
  const response = await fetch(`${API_BASE_URL}/rooms/${encodeURIComponent(roomId)}/prompts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playerId, text }),
  });
  if (response.status === 201) {
    const { promptId } = await response.json();
    return { ok: true, promptId };
  }
  if (response.status === 400) return { ok: false, reason: "no-such-player" };
  if (response.status === 409) return { ok: false, reason: "limit-reached" };
  return { ok: false, reason: "unknown" };
}

/** The end-of-game recap — null for a room that doesn't exist. Meaningful any time, but only really intended to be fetched once a room's status is "completed". */
export async function fetchGameSummary(roomId: string): Promise<GameSummaryProjection | null> {
  const response = await fetch(`${API_BASE_URL}/rooms/${encodeURIComponent(roomId)}/results`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GET /rooms/:roomId/results failed: ${response.status}`);
  return response.json();
}
