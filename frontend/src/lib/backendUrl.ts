/**
 * The backend always runs as its own process on this port, regardless
 * of which port is serving the frontend itself (Vite's dev port, or
 * whatever a static host uses in production).
 */
const BACKEND_PORT = 3000;

/**
 * Same hostname the page itself was loaded from, so a phone on the
 * host's own local network reaches the backend at that same machine's
 * LAN IP rather than its own (useless) localhost — hardcoding
 * "localhost" here would only ever work on the one device actually
 * running the dev server. Only the port differs, since the backend is
 * a separate process from whatever's serving this frontend. Override
 * entirely via VITE_API_BASE_URL/VITE_WS_BASE_URL (see api/client.ts
 * and ws/socket.ts) for anything that isn't "same host, port 3000" —
 * a real deployment, for instance.
 */
export function defaultHttpBaseUrl(): string {
  return `http://${window.location.hostname}:${BACKEND_PORT}`;
}

export function defaultWsBaseUrl(): string {
  return `ws://${window.location.hostname}:${BACKEND_PORT}`;
}
