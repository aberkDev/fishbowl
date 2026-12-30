/**
 * In local dev, the backend runs as its own process on this fixed port,
 * separate from whatever's serving the frontend (Vite's dev port). In
 * production the Fastify backend serves the built frontend itself —
 * same origin, same port — so no fixed port applies there at all.
 */
const DEV_BACKEND_PORT = 3000;

/**
 * Same hostname the page itself was loaded from, so a phone on the
 * host's own local network reaches the backend at that same machine's
 * LAN IP rather than its own (useless) localhost — hardcoding
 * "localhost" here would only ever work on the one device actually
 * running the dev server. In dev only the port differs, since the
 * backend is a separate process from whatever's serving this frontend;
 * in a production build (import.meta.env.DEV is false) the backend
 * serves this frontend itself, so same-origin is always correct.
 * Override entirely via VITE_API_BASE_URL/VITE_WS_BASE_URL (see
 * api/client.ts and ws/socket.ts) for anything else.
 */
export function defaultHttpBaseUrl(): string {
  if (import.meta.env.DEV) {
    return `http://${window.location.hostname}:${DEV_BACKEND_PORT}`;
  }
  return window.location.origin;
}

export function defaultWsBaseUrl(): string {
  if (import.meta.env.DEV) {
    return `ws://${window.location.hostname}:${DEV_BACKEND_PORT}`;
  }
  const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${wsProtocol}//${window.location.host}`;
}
