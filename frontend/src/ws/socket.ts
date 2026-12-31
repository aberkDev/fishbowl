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
  /** Sends on whatever socket is currently open. A no-op while a reconnect is in flight — callers already guard their own actions on nothing else needing to happen in that case (same as a dropped connectToRoom socket would). */
  send: (message: ClientToServerMessage) => void;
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
  // Set from every room-state this connection actually applies — compared
  // against each status-check-result below so a socket that's quietly
  // stopped receiving broadcasts (readyState still reports OPEN; a
  // one-way-broken connection, say) gets noticed and reconnected even
  // though nothing ever fires a close/error event for it.
  let lastKnownEventNumber: number | null = null;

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

  function handleMessage(message: ServerToClientMessage): void {
    if (message.type === "room-state" && message.state.latestEventNumber !== undefined) {
      lastKnownEventNumber = message.state.latestEventNumber;
    }
    if (message.type === "status-check-result") {
      // Out of sync — the server's moved on further than the last
      // room-state we actually got told about. Force a fresh connection
      // the same way a real drop does; the new one's own room-state push
      // re-syncs it, same as recovering a dropped connection does.
      if (lastKnownEventNumber !== null && message.latestEventNumber > lastKnownEventNumber) {
        socket?.close();
      }
      return; // internal-only — the caller never asked for this one
    }
    onMessage(message);
  }

  function open(): void {
    if (closedByCaller) return;
    socket = connectToRoom(roomId, handleMessage);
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
    if (socket == null || socket.readyState !== WebSocket.OPEN) {
      setStatus("disconnected");
      scheduleReconnect();
      return;
    }
    send(socket, { type: "status-check", roomId });
  }, HEALTH_CHECK_INTERVAL_MS);

  return {
    send: (message) => {
      if (socket?.readyState === WebSocket.OPEN) send(socket, message);
    },
    close: () => {
      closedByCaller = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(healthCheckTimer);
      socket?.close();
    },
  };
}
