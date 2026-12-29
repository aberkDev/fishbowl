import { describe, expect, it, beforeAll, afterAll } from "vitest";
import WebSocket from "ws";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";
import { createRoom } from "../../src/rooms/roomService.js";
import type { FastifyInstance } from "fastify";
import type { ServerToClientMessage } from "../../../shared/contracts/wsMessages.js";

/**
 * Functional tier for the realtime channel: a real Fastify server on an
 * ephemeral port, driven by a real `ws` client, against real local Mongo
 * (Testcontainers) — no mocking of the framework or the database.
 */
describe("WS /ws/rooms/:roomId", () => {
  let app: FastifyInstance;
  let port: number;
  let container: StartedMongoDBContainer;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    await connectMongo(`${container.getConnectionString()}?directConnection=true`);

    app = await buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    port = address.port;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await disconnectMongo();
    await container.stop();
  });

  // A message can arrive (and fire the underlying 'message' event) before
  // a test gets around to awaiting it — registering a fresh .once()
  // listener right when nextMessage() is called would silently miss any
  // message that already arrived, since EventEmitter doesn't replay past
  // emissions. Queueing every message from the moment each socket opens,
  // and having nextMessage() pull from that queue (waiting only if it's
  // empty), makes message order the only thing that matters.
  function connect(roomId: string): WebSocket {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/rooms/${roomId}`);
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

  it("echoes NOT_IMPLEMENTED for an in-game action", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await new Promise((resolve) => socket.once("open", resolve));
    await expectInitialSnapshot(socket, roomId, 0);
    socket.send(JSON.stringify({ type: "start-turn", roomId, turnId: "t1" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "NOT_IMPLEMENTED: start-turn" });
    socket.close();
  });

  it("replies with an error for invalid JSON", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await new Promise((resolve) => socket.once("open", resolve));
    await expectInitialSnapshot(socket, roomId, 0);
    socket.send("not json");

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "invalid JSON" });
    socket.close();
  });

  it("errors immediately on connect for a room that doesn't exist, and again on an explicit join", async () => {
    const socket = connect("no-such-room");
    await new Promise((resolve) => socket.once("open", resolve));

    const onConnectError = await nextMessage(socket);
    expect(onConnectError).toEqual({ type: "error", message: "no such room" });

    socket.send(JSON.stringify({ type: "join-room", roomId: "no-such-room", displayName: "Aunt Carol" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such room" });
    socket.close();
  });

  it("joins a room, assigns a playerId, and broadcasts the roster to every socket in it", async () => {
    const { roomId, joinCode } = await createRoom("Host");

    const playerSocket = connect(roomId);
    await new Promise((resolve) => playerSocket.once("open", resolve));
    await expectInitialSnapshot(playerSocket, roomId, 0); // room exists, nobody's joined yet

    playerSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Aunt Carol" }));

    const joined = await nextMessage(playerSocket);
    expect(joined).toMatchObject({ type: "joined", roomId });
    if (joined.type !== "joined") throw new Error("expected joined");
    const playerId = joined.playerId;
    expect(typeof playerId).toBe("string");

    const roomState = await nextMessage(playerSocket);
    expect(roomState).toEqual({
      type: "room-state",
      roomId,
      state: {
        roomId,
        joinCode,
        status: "lobby",
        players: [{ playerId, displayName: "Aunt Carol", teamId: null, promptCount: 0 }],
      },
    });

    // A second socket (e.g. the host's TV screen) watching the same room
    // sees the roster update too, not just the socket that joined.
    const watcherSocket = connect(roomId);
    await new Promise((resolve) => watcherSocket.once("open", resolve));
    await expectInitialSnapshot(watcherSocket, roomId, 1); // Aunt Carol already joined

    watcherSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Uncle Bob" }));
    await nextMessage(watcherSocket); // its own "joined"
    await nextMessage(watcherSocket); // its own room-state echo

    const updateSeenByFirstSocket = await nextMessage(playerSocket);
    expect(updateSeenByFirstSocket.type).toBe("room-state");
    if (updateSeenByFirstSocket.type === "room-state") {
      expect(updateSeenByFirstSocket.state.players).toHaveLength(2);
    }

    playerSocket.close();
    watcherSocket.close();
  });

  it("lets a player self-organize onto a team, broadcasting the change", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await new Promise((resolve) => socket.once("open", resolve));
    await expectInitialSnapshot(socket, roomId, 0);

    socket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Cousin Dana" }));

    const joined = await nextMessage(socket);
    if (joined.type !== "joined") throw new Error("expected joined");
    await nextMessage(socket); // room-state from the join itself

    socket.send(JSON.stringify({ type: "join-team", roomId, playerId: joined.playerId, teamId: "team-2" }));
    const afterTeamPick = await nextMessage(socket);
    expect(afterTeamPick.type).toBe("room-state");
    if (afterTeamPick.type === "room-state") {
      expect(afterTeamPick.state.players[0]).toEqual({
        playerId: joined.playerId,
        displayName: "Cousin Dana",
        teamId: "team-2",
        promptCount: 0,
      });
    }

    socket.close();
  });

  it("lets a player leave on their own, dropping just them from the roster", async () => {
    const { roomId } = await createRoom("Host");

    const leavingSocket = connect(roomId);
    await new Promise((resolve) => leavingSocket.once("open", resolve));
    await expectInitialSnapshot(leavingSocket, roomId, 0);
    leavingSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Cousin Dana" }));
    const joined = await nextMessage(leavingSocket);
    if (joined.type !== "joined") throw new Error("expected joined");
    await nextMessage(leavingSocket); // room-state from the join itself

    const watcherSocket = connect(roomId);
    await new Promise((resolve) => watcherSocket.once("open", resolve));
    await expectInitialSnapshot(watcherSocket, roomId, 1);

    leavingSocket.send(JSON.stringify({ type: "leave-room", roomId, playerId: joined.playerId }));

    const afterLeaveSeenByLeaver = await nextMessage(leavingSocket);
    expect(afterLeaveSeenByLeaver.type).toBe("room-state");
    if (afterLeaveSeenByLeaver.type === "room-state") {
      expect(afterLeaveSeenByLeaver.state.players).toHaveLength(0);
    }

    const afterLeaveSeenByWatcher = await nextMessage(watcherSocket);
    expect(afterLeaveSeenByWatcher.type).toBe("room-state");
    if (afterLeaveSeenByWatcher.type === "room-state") {
      expect(afterLeaveSeenByWatcher.state.players).toHaveLength(0);
    }

    leavingSocket.close();
    watcherSocket.close();
  });

  it("errors leaving for a player that doesn't exist", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await new Promise((resolve) => socket.once("open", resolve));
    await expectInitialSnapshot(socket, roomId, 0);

    socket.send(JSON.stringify({ type: "leave-room", roomId, playerId: "no-such-player" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such player in this room" });
    socket.close();
  });

  it("broadcasts room-cancelled to every socket when the host cancels, via the REST endpoint", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await new Promise((resolve) => socket.once("open", resolve));
    await expectInitialSnapshot(socket, roomId, 0);

    const originalFlags = process.env.FEATURE_FLAGS_ENABLED;
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const response = await app.inject({ method: "POST", url: `/rooms/${roomId}/cancel` });
    process.env.FEATURE_FLAGS_ENABLED = originalFlags;
    expect(response.statusCode).toBe(200);

    const cancelled = await nextMessage(socket);
    expect(cancelled).toEqual({ type: "room-cancelled", roomId });
    socket.close();
  });

  it("errors picking a team for a player that doesn't exist", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await new Promise((resolve) => socket.once("open", resolve));
    await expectInitialSnapshot(socket, roomId, 0);

    socket.send(JSON.stringify({ type: "join-team", roomId, playerId: "no-such-player", teamId: "team-1" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such player in this room" });
    socket.close();
  });

  it("lets the first player to join start the game, broadcasting the new status", async () => {
    const { roomId } = await createRoom("Host");
    const firstSocket = connect(roomId);
    await new Promise((resolve) => firstSocket.once("open", resolve));
    await expectInitialSnapshot(firstSocket, roomId, 0);
    firstSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Aunt Carol" }));
    const firstJoined = await nextMessage(firstSocket);
    if (firstJoined.type !== "joined") throw new Error("expected joined");
    await nextMessage(firstSocket); // room-state from its own join

    const secondSocket = connect(roomId);
    await new Promise((resolve) => secondSocket.once("open", resolve));
    await expectInitialSnapshot(secondSocket, roomId, 1);
    secondSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Uncle Bob" }));
    const secondJoined = await nextMessage(secondSocket);
    if (secondJoined.type !== "joined") throw new Error("expected joined");
    await nextMessage(secondSocket); // its own room-state echo
    await nextMessage(firstSocket); // first socket sees Uncle Bob join too

    firstSocket.send(JSON.stringify({ type: "start-game", roomId, playerId: firstJoined.playerId }));

    const afterStart = await nextMessage(firstSocket);
    expect(afterStart).toMatchObject({ type: "room-state", state: { status: "in-progress" } });

    firstSocket.close();
    secondSocket.close();
  });

  it("rejects start-game from anyone other than the first player to join", async () => {
    const { roomId } = await createRoom("Host");
    const firstSocket = connect(roomId);
    await new Promise((resolve) => firstSocket.once("open", resolve));
    await expectInitialSnapshot(firstSocket, roomId, 0);
    firstSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Aunt Carol" }));
    await nextMessage(firstSocket); // joined
    await nextMessage(firstSocket); // room-state

    const secondSocket = connect(roomId);
    await new Promise((resolve) => secondSocket.once("open", resolve));
    await expectInitialSnapshot(secondSocket, roomId, 1);
    secondSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Uncle Bob" }));
    const secondJoined = await nextMessage(secondSocket);
    if (secondJoined.type !== "joined") throw new Error("expected joined");
    await nextMessage(secondSocket); // its own room-state echo
    await nextMessage(firstSocket); // first socket sees the second join too

    secondSocket.send(JSON.stringify({ type: "start-game", roomId, playerId: secondJoined.playerId }));

    const reply = await nextMessage(secondSocket);
    expect(reply).toEqual({ type: "error", message: "only the first player to join can start the game" });

    firstSocket.close();
    secondSocket.close();
  });

  it("errors starting a room that doesn't exist", async () => {
    const socket = connect("no-such-room");
    await new Promise((resolve) => socket.once("open", resolve));
    await nextMessage(socket); // the connect-time "no such room" error

    socket.send(JSON.stringify({ type: "start-game", roomId: "no-such-room", playerId: "whoever" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such room" });
    socket.close();
  });
});
