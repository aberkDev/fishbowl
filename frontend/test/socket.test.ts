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

  it("reconnects when a status-check-result reports an event number past what the last room-state told it about", async () => {
    const roomId = "room-stale";
    mockServer = new Server(`ws://localhost:3000/ws/rooms/${roomId}`);

    let connectionCount = 0;
    mockServer.on("connection", (serverSocket) => {
      connectionCount++;
      const attempt = connectionCount;
      // The first connection's snapshot claims event #1 — on purpose
      // stale, to simulate a connection that's silently stopped
      // receiving broadcasts despite still reporting OPEN. The second
      // (reconnected) one is answered as fully caught up.
      serverSocket.send(JSON.stringify({ type: "room-state", roomId, state: { attempt, latestEventNumber: attempt === 1 ? 1 : 5 } }));
      serverSocket.on("message", (data: unknown) => {
        const message = JSON.parse(data as string) as { type: string };
        if (message.type === "status-check") {
          serverSocket.send(JSON.stringify({ type: "status-check-result", roomId, latestEventNumber: 5 }));
        }
      });
    });

    const received: unknown[] = [];
    const onMessage = vi.fn((message: unknown) => received.push(message));
    const onStatusChange = vi.fn();

    const connection = connectToRoomResilient(roomId, onMessage, onStatusChange);

    await vi.waitFor(() => expect(received).toContainEqual({ type: "room-state", roomId, state: { attempt: 1, latestEventNumber: 1 } }));

    // Waits out a real health-check tick (sends status-check), sees the
    // mismatch (5 > 1), and force-reconnects — all with no server-side
    // drop and no action from the caller.
    await vi.waitFor(() => expect(connectionCount).toBe(2), { timeout: 10_000 });
    await vi.waitFor(() => expect(received).toContainEqual({ type: "room-state", roomId, state: { attempt: 2, latestEventNumber: 5 } }));

    // The internal status-check-result itself never reaches the caller.
    expect(received.some((m) => (m as { type: string }).type === "status-check-result")).toBe(false);

    connection.close();
  }, 20_000);

  it("sends on the live socket, and routes through the new one after a reconnect rather than a stale closed one", async () => {
    // Regression test for a real party-night bug: a player's phone
    // connection went stale mid-game (screen lock/wifi blip), and that
    // player's "Start" button press was silently swallowed because
    // nothing on the player side ever noticed the drop or reconnected.
    // This proves the fix at its root: a message sent on a
    // ResilientConnection always goes out over whichever socket is
    // actually live right now, including right after an automatic
    // reconnect — never a closed one the caller doesn't know about.
    const roomId = "room-resend";
    mockServer = new Server(`ws://localhost:3000/ws/rooms/${roomId}`);

    let connectionCount = 0;
    const receivedByServer: unknown[] = [];
    let firstServerSocket: unknown;
    mockServer.on("connection", (serverSocket) => {
      connectionCount++;
      if (connectionCount === 1) firstServerSocket = serverSocket;
      serverSocket.send(JSON.stringify({ type: "room-state", roomId, state: { attempt: connectionCount } }));
      serverSocket.on("message", (data: unknown) => {
        receivedByServer.push(JSON.parse(data as string));
      });
    });

    const onStatusChange = vi.fn();
    const connection = connectToRoomResilient(roomId, vi.fn(), onStatusChange);

    await vi.waitFor(() => expect(onStatusChange).toHaveBeenCalledWith("connected"));

    connection.send({ type: "start-turn", roomId, playerId: "player-3" });
    await vi.waitFor(() => expect(receivedByServer).toContainEqual({ type: "start-turn", roomId, playerId: "player-3" }));

    // The connection goes stale and comes back, exactly like the health
    // check recovering a zombie socket mid-game.
    (firstServerSocket as { close: () => void }).close();
    await vi.waitFor(() => expect(onStatusChange).toHaveBeenCalledWith("disconnected"));
    await vi.waitFor(() => expect(connectionCount).toBe(2), { timeout: 5000 });
    await vi.waitFor(() => expect(onStatusChange).toHaveBeenLastCalledWith("connected"));

    // The same send() call, now with no new socket reference the caller
    // has to manage, still reaches the server — over the new connection.
    connection.send({ type: "mark-correct", roomId, playerId: "player-3", turnId: "turn-1" });
    await vi.waitFor(() =>
      expect(receivedByServer).toContainEqual({ type: "mark-correct", roomId, playerId: "player-3", turnId: "turn-1" }),
    );

    connection.close();
  }, 15_000);

  it("send() is a safe no-op while no socket is currently open, rather than throwing or silently queuing", async () => {
    const roomId = "room-no-socket-yet";
    // No mock server listening at all — the socket never reaches OPEN.
    const connection = connectToRoomResilient(roomId, vi.fn());

    expect(() => connection.send({ type: "start-turn", roomId, playerId: "player-1" })).not.toThrow();

    connection.close();
  });
});
