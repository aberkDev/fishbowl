import { describe, expect, it, afterEach } from "vitest";
import { Server } from "mock-socket";
import { connectToRoom } from "../src/ws/socket";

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
