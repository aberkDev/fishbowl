const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000";

export async function fetchHello(): Promise<{ message: string }> {
  const response = await fetch(`${API_BASE_URL}/hello`);
  if (!response.ok) throw new Error(`GET /hello failed: ${response.status}`);
  return response.json();
}

/** Host-only. Proves the Google ID token round-trips to the backend. */
export async function createRoom(
  hostIdToken: string,
  hostDisplayName: string,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${API_BASE_URL}/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${hostIdToken}`,
    },
    body: JSON.stringify({ hostDisplayName }),
  });
  return { status: response.status, body: await response.json() };
}
