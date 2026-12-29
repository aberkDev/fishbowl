import type { ClientToServerMessage, ServerToClientMessage } from "../../../shared/contracts/wsMessages";

const WS_BASE_URL = import.meta.env.VITE_WS_BASE_URL ?? "ws://localhost:3000";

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
