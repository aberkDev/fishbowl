import type { ClientToServerMessage, ServerToClientMessage } from "../../../shared/contracts/wsMessages";
import { defaultWsBaseUrl } from "../lib/backendUrl";

const WS_BASE_URL = import.meta.env.VITE_WS_BASE_URL ?? defaultWsBaseUrl();

export function connectToRoom(
  roomId: string,
  onMessage: (message: ServerToClientMessage) => void,
): WebSocket {
  const socket = new WebSocket(`${WS_BASE_URL}/ws/rooms/${roomId}`);
  socket.addEventListener("message", (event) => {
    onMessage(JSON.parse(event.data as string));
  });
  return socket;
}

export function send(socket: WebSocket, message: ClientToServerMessage): void {
  socket.send(JSON.stringify(message));
}

export type ConnectionStatus = "connected" | "disconnected";

export interface ResilientConnection {
  /** Stops reconnect attempts and the background health check, and closes whatever socket is currently open. */
  close: () => void;
}

/** How often to double-check the socket's actual readyState — a belt-and-braces check alongside the close/error events below, in case a connection ever goes quietly stale without either firing. */
const HEALTH_CHECK_INTERVAL_MS = 5000;
/** A short pause before reconnecting rather than hammering the server immediately — generous enough to ride out a brief network blip. */
const RECONNECT_DELAY_MS = 2000;

/**
 * Same contract as connectToRoom, but self-healing: if the socket drops
 * (a clean close, an error, or just quietly going stale) that's detected
 * and a fresh connection to the same room is opened automatically. No
 * extra "catch up" step is needed on top of that — every new connection
 * to /ws/rooms/:roomId gets the room's current state pushed immediately
 * (see backend/src/ws/gameSocket.ts), so reconnecting *is* re-syncing.
 *
 * `onStatusChange` fires only on actual transitions (not on every health
 * check), so a caller can show a "reconnecting" indicator without it
 * flickering.
 */
export function connectToRoomResilient(
  roomId: string,
  onMessage: (message: ServerToClientMessage) => void,
  onStatusChange?: (status: ConnectionStatus) => void,
): ResilientConnection {
  let socket: WebSocket | null = null;
  let closedByCaller = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let lastStatus: ConnectionStatus | null = null;

  function setStatus(status: ConnectionStatus): void {
    if (status === lastStatus) return;
    lastStatus = status;
    onStatusChange?.(status);
  }

  function scheduleReconnect(): void {
    if (closedByCaller || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      open();
    }, RECONNECT_DELAY_MS);
  }

  function open(): void {
    if (closedByCaller) return;
    socket = connectToRoom(roomId, onMessage);
    socket.addEventListener("open", () => setStatus("connected"));
    socket.addEventListener("close", () => {
      setStatus("disconnected");
      scheduleReconnect();
    });
    socket.addEventListener("error", () => {
      setStatus("disconnected");
    });
  }

  open();

  const healthCheckTimer = setInterval(() => {
    if (closedByCaller) return;
    const isHealthy = socket != null && socket.readyState === WebSocket.OPEN;
    if (!isHealthy) {
      setStatus("disconnected");
      scheduleReconnect();
    }
  }, HEALTH_CHECK_INTERVAL_MS);

  return {
    close: () => {
      closedByCaller = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(healthCheckTimer);
      socket?.close();
    },
  };
}
