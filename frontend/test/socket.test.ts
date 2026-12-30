import { describe, expect, it, afterEach, vi } from "vitest";
import { Server } from "mock-socket";
import { connectToRoom, connectToRoomResilient } from "../src/ws/socket";

/**
 * Proves the WebSocket mocking approach chosen for this project
 * (mock-socket, since MSW doesn't cover WebSocket) actually works.
 */
describe("connectToRoom", () => {
  let mockServer: Server | undefined;

  afterEach(() => {
    mockServer?.stop();
  });

  it("receives and parses a server-to-client message", async () => {
    const roomId = "room-123";
    mockServer = new Server(`ws://localhost:3000/ws/rooms/${roomId}`);

    const received: unknown[] = [];
    mockServer.on("connection", (socket) => {
      socket.send(JSON.stringify({ type: "room-state", roomId, state: {} }));
    });

    await new Promise<void>((resolve) => {
      const socket = connectToRoom(roomId, (message) => {
        received.push(message);
        resolve();
        socket.close();
      });
    });

    expect(received).toEqual([{ type: "room-state", roomId, state: {} }]);
  });
});

describe("connectToRoomResilient", () => {
  let mockServer: Server | undefined;

  afterEach(() => {
    mockServer?.stop();
  });

  it("reconnects and keeps receiving messages after the server drops the connection", async () => {
    // Longer than the default: connectToRoomResilient waits out a real
    // RECONNECT_DELAY_MS pause before trying again.
    const roomId = "room-resilient";
    mockServer = new Server(`ws://localhost:3000/ws/rooms/${roomId}`);

    let connectionCount = 0;
    let firstServerSocket: unknown;
    mockServer.on("connection", (serverSocket) => {
      connectionCount++;
      if (connectionCount === 1) firstServerSocket = serverSocket;
      // Every connection (the first one and the reconnect alike) gets a
      // room-state push immediately, same as the real backend.
      serverSocket.send(JSON.stringify({ type: "room-state", roomId, state: { attempt: connectionCount } }));
    });

    const received: unknown[] = [];
    const onMessage = vi.fn((message: unknown) => received.push(message));
    const onStatusChange = vi.fn();

    const connection = connectToRoomResilient(roomId, onMessage, onStatusChange);

    await vi.waitFor(() => expect(onStatusChange).toHaveBeenCalledWith("connected"));
    await vi.waitFor(() => expect(received).toContainEqual({ type: "room-state", roomId, state: { attempt: 1 } }));

    // Simulate the connection dropping from the server's side (e.g. the
    // backend restarting, or a network blip) — the client should notice
    // and come back on its own, with no action from the caller.
    (firstServerSocket as { close: () => void }).close();

    await vi.waitFor(() => expect(onStatusChange).toHaveBeenCalledWith("disconnected"));
    await vi.waitFor(() => expect(connectionCount).toBe(2), { timeout: 5000 });
    await vi.waitFor(() => expect(received).toContainEqual({ type: "room-state", roomId, state: { attempt: 2 } }));
    await vi.waitFor(() => expect(onStatusChange).toHaveBeenLastCalledWith("connected"));

    connection.close();
  }, 15_000);
});
