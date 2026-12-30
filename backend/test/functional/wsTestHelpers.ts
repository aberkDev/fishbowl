import WebSocket from "ws";
import { expect } from "vitest";
import type { ServerToClientMessage } from "../../../shared/contracts/wsMessages.js";

/**
 * Shared by every functional test that drives the realtime channel with a
 * real `ws` client. A message can arrive (and fire the underlying
 * 'message' event) before a test gets around to awaiting it — registering
 * a fresh .once() listener right when nextMessage() is called would
 * silently miss any message that already arrived, since EventEmitter
 * doesn't replay past emissions. Queueing every message from the moment
 * each socket opens, and having nextMessage() pull from that queue
 * (waiting only if it's empty), makes message order the only thing that
 * matters.
 */
export function makeWsTestHelpers(getPort: () => number): {
  connect: (roomId: string) => WebSocket;
  open: (socket: WebSocket) => Promise<void>;
  nextMessage: (socket: WebSocket) => Promise<ServerToClientMessage>;
  expectInitialSnapshot: (socket: WebSocket, roomId: string, expectedPlayerCount: number) => Promise<void>;
} {
  function connect(roomId: string): WebSocket {
    const socket = new WebSocket(`ws://127.0.0.1:${getPort()}/ws/rooms/${roomId}`);
    const queue: ServerToClientMessage[] = [];
    const waiters: Array<(m: ServerToClientMessage) => void> = [];
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      const waiter = waiters.shift();
      if (waiter) waiter(message);
      else queue.push(message);
    });
    (socket as unknown as { nextMessage: () => Promise<ServerToClientMessage> }).nextMessage = () => {
      const queued = queue.shift();
      if (queued) return Promise.resolve(queued);
      return new Promise((resolve) => waiters.push(resolve));
    };
    return socket;
  }

  function open(socket: WebSocket): Promise<void> {
    return new Promise((resolve) => socket.once("open", () => resolve()));
  }

  function nextMessage(socket: WebSocket): Promise<ServerToClientMessage> {
    return (socket as unknown as { nextMessage: () => Promise<ServerToClientMessage> }).nextMessage();
  }

  /** Every socket gets an immediate room-state snapshot on connect (if the room exists) — consume it. */
  async function expectInitialSnapshot(socket: WebSocket, roomId: string, expectedPlayerCount: number): Promise<void> {
    const snapshot = await nextMessage(socket);
    expect(snapshot.type).toBe("room-state");
    if (snapshot.type === "room-state") {
      expect(snapshot.roomId).toBe(roomId);
      expect(snapshot.state.players).toHaveLength(expectedPlayerCount);
    }
  }

  return { connect, open, nextMessage, expectInitialSnapshot };
}
