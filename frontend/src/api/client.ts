const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000";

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
