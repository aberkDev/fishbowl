import { describe, expect, it, beforeAll, afterAll } from "vitest";
import type WebSocket from "ws";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";
import { addPlayer, createRoom, submitPrompt } from "../../src/rooms/roomService.js";
import type { FastifyInstance } from "fastify";
import { makeWsTestHelpers } from "./wsTestHelpers.js";

/**
 * Functional tier for the realtime channel: a real Fastify server on an
 * ephemeral port, driven by a real `ws` client, against real local Mongo
 * (Testcontainers) — no mocking of the framework or the database. This
 * file covers the lobby (join/team/leave/cancel/start-game); round-by-
 * round turn mechanics are covered in gameEngine.functional.test.ts.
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

  const { connect, open, nextMessage, expectInitialSnapshot } = makeWsTestHelpers(() => port);

  it("replies with an error for an unrecognized message type", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 0);
    socket.send(JSON.stringify({ type: "totally-bogus-type", roomId }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "NOT_IMPLEMENTED: totally-bogus-type" });
    socket.close();
  });

  it("replies with an error for invalid JSON", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 0);
    socket.send("not json");

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "invalid JSON" });
    socket.close();
  });

  it("errors immediately on connect for a room that doesn't exist, and again on an explicit join", async () => {
    const socket = connect("no-such-room");
    await open(socket);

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
    await open(playerSocket);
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
        currentRound: null,
        scores: { "team-1": 0, "team-2": 0 },
        activeTurn: null,
        teamNextIndex: { "team-1": 0, "team-2": 0 },
        latestEventNumber: expect.any(Number),
        acceptedPromptsThisRound: [],
      },
    });

    // A second socket (e.g. the host's TV screen) watching the same room
    // sees the roster update too, not just the socket that joined.
    const watcherSocket = connect(roomId);
    await open(watcherSocket);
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
    await open(socket);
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
    await open(leavingSocket);
    await expectInitialSnapshot(leavingSocket, roomId, 0);
    leavingSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Cousin Dana" }));
    const joined = await nextMessage(leavingSocket);
    if (joined.type !== "joined") throw new Error("expected joined");
    await nextMessage(leavingSocket); // room-state from the join itself

    const watcherSocket = connect(roomId);
    await open(watcherSocket);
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
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 0);

    socket.send(JSON.stringify({ type: "leave-room", roomId, playerId: "no-such-player" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such player in this room" });
    socket.close();
  });

  it("broadcasts room-cancelled to every socket when the host cancels, via the REST endpoint", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await open(socket);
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
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 0);

    socket.send(JSON.stringify({ type: "join-team", roomId, playerId: "no-such-player", teamId: "team-1" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such player in this room" });
    socket.close();
  });

  /** Joins two players and puts one on each team — the minimum needed for start-game to succeed. */
  async function joinTwoPlayersOnOpposingTeams(
    roomId: string,
  ): Promise<{ firstSocket: WebSocket; secondSocket: WebSocket; firstPlayerId: string; secondPlayerId: string }> {
    const firstSocket = connect(roomId);
    await open(firstSocket);
    await expectInitialSnapshot(firstSocket, roomId, 0);
    firstSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Aunt Carol" }));
    const firstJoined = await nextMessage(firstSocket);
    if (firstJoined.type !== "joined") throw new Error("expected joined");
    await nextMessage(firstSocket); // room-state from its own join

    const secondSocket = connect(roomId);
    await open(secondSocket);
    await expectInitialSnapshot(secondSocket, roomId, 1);
    secondSocket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Uncle Bob" }));
    const secondJoined = await nextMessage(secondSocket);
    if (secondJoined.type !== "joined") throw new Error("expected joined");
    await nextMessage(secondSocket); // its own room-state echo
    await nextMessage(firstSocket); // first socket sees the second join too

    firstSocket.send(JSON.stringify({ type: "join-team", roomId, playerId: firstJoined.playerId, teamId: "team-1" }));
    await nextMessage(firstSocket);
    await nextMessage(secondSocket);

    secondSocket.send(JSON.stringify({ type: "join-team", roomId, playerId: secondJoined.playerId, teamId: "team-2" }));
    await nextMessage(firstSocket);
    await nextMessage(secondSocket);

    return { firstSocket, secondSocket, firstPlayerId: firstJoined.playerId, secondPlayerId: secondJoined.playerId };
  }

  it("lets the first player to join start the game, broadcasting the new status", async () => {
    const { roomId } = await createRoom("Host");
    const { firstSocket, secondSocket, firstPlayerId } = await joinTwoPlayersOnOpposingTeams(roomId);

    // Round 1 needs at least one prompt in the pool to actually open a
    // turn with — otherwise there's nothing to play and the room
    // cascades straight through to "completed" (see gameEngine.functional.test.ts).
    await app.inject({ method: "POST", url: `/rooms/${roomId}/prompts`, payload: { playerId: firstPlayerId, text: "A rubber chicken" } });
    await nextMessage(firstSocket); // room-state from the prompt-count update
    await nextMessage(secondSocket);

    firstSocket.send(JSON.stringify({ type: "start-game", roomId, playerId: firstPlayerId }));

    const afterStart = await nextMessage(firstSocket);
    expect(afterStart).toMatchObject({ type: "room-state", state: { status: "in-progress", currentRound: 1 } });

    firstSocket.close();
    secondSocket.close();
  });

  it("rejects start-game before both teams have at least one player", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 0);
    socket.send(JSON.stringify({ type: "join-room", roomId, displayName: "Aunt Carol" }));
    const joined = await nextMessage(socket);
    if (joined.type !== "joined") throw new Error("expected joined");
    await nextMessage(socket); // room-state from the join

    socket.send(JSON.stringify({ type: "start-game", roomId, playerId: joined.playerId }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "both teams need at least one player before starting" });
    socket.close();
  });

  it("rejects start-game from anyone other than the first player to join", async () => {
    const { roomId } = await createRoom("Host");
    const { firstSocket, secondSocket, secondPlayerId } = await joinTwoPlayersOnOpposingTeams(roomId);

    secondSocket.send(JSON.stringify({ type: "start-game", roomId, playerId: secondPlayerId }));

    const reply = await nextMessage(secondSocket);
    expect(reply).toEqual({ type: "error", message: "only the first player to join can start the game" });

    firstSocket.close();
    secondSocket.close();
  });

  it("broadcasts props-given to every socket when a player gives another player props", async () => {
    const { roomId } = await createRoom("Host");
    const { firstSocket, secondSocket, secondPlayerId } = await joinTwoPlayersOnOpposingTeams(roomId);

    // A watcher (the host's TV, say) sees it too, not just the two players.
    const watcherSocket = connect(roomId);
    await open(watcherSocket);
    await expectInitialSnapshot(watcherSocket, roomId, 2);

    firstSocket.send(JSON.stringify({ type: "give-props", roomId, playerId: secondPlayerId }));

    expect(await nextMessage(firstSocket)).toEqual({ type: "props-given", roomId, playerId: secondPlayerId });
    expect(await nextMessage(secondSocket)).toEqual({ type: "props-given", roomId, playerId: secondPlayerId });
    expect(await nextMessage(watcherSocket)).toEqual({ type: "props-given", roomId, playerId: secondPlayerId });

    firstSocket.close();
    secondSocket.close();
    watcherSocket.close();
  });

  it("errors giving props to a player that doesn't exist", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 0);

    socket.send(JSON.stringify({ type: "give-props", roomId, playerId: "no-such-player" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such player in this room" });
    socket.close();
  });

  it("errors giving props in a room that doesn't exist", async () => {
    const socket = connect("no-such-room");
    await open(socket);
    await nextMessage(socket); // the connect-time "no such room" error

    socket.send(JSON.stringify({ type: "give-props", roomId: "no-such-room", playerId: "whoever" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such room" });
    socket.close();
  });

  it("broadcasts prompt-reaction-updated with an accumulating tally across different players, to every socket", async () => {
    const { roomId } = await createRoom("Host");
    const carolId = (await addPlayer(roomId, "Aunt Carol")) as string;
    const bobId = (await addPlayer(roomId, "Uncle Bob")) as string;
    const { promptId } = (await submitPrompt(roomId, carolId, "A rubber chicken")) as { promptId: string };
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 2); // Aunt Carol + Uncle Bob, added above

    const watcherSocket = connect(roomId);
    await open(watcherSocket);
    await expectInitialSnapshot(watcherSocket, roomId, 2);

    socket.send(JSON.stringify({ type: "react-to-prompt", roomId, promptId, playerId: carolId, reaction: "😂" }));
    expect(await nextMessage(socket)).toEqual({
      type: "prompt-reaction-updated",
      roomId,
      promptId,
      counts: { "😂": 1, "👍": 0, "👎": 0, "😍": 0, "😴": 0 },
    });
    expect(await nextMessage(watcherSocket)).toEqual({
      type: "prompt-reaction-updated",
      roomId,
      promptId,
      counts: { "😂": 1, "👍": 0, "👎": 0, "😍": 0, "😴": 0 },
    });

    // A second reaction from a different player (even a different emoji,
    // even from a different socket) adds to the same tally rather than
    // replacing it.
    watcherSocket.send(JSON.stringify({ type: "react-to-prompt", roomId, promptId, playerId: bobId, reaction: "👍" }));
    expect(await nextMessage(socket)).toEqual({
      type: "prompt-reaction-updated",
      roomId,
      promptId,
      counts: { "😂": 1, "👍": 1, "👎": 0, "😍": 0, "😴": 0 },
    });

    socket.close();
    watcherSocket.close();
  });

  it("toggles a player's own reaction off on a second tap, instead of accumulating it", async () => {
    const { roomId } = await createRoom("Host");
    const carolId = (await addPlayer(roomId, "Aunt Carol")) as string;
    const { promptId } = (await submitPrompt(roomId, carolId, "A rubber chicken")) as { promptId: string };
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 1);

    socket.send(JSON.stringify({ type: "react-to-prompt", roomId, promptId, playerId: carolId, reaction: "😂" }));
    expect(await nextMessage(socket)).toEqual({
      type: "prompt-reaction-updated",
      roomId,
      promptId,
      counts: { "😂": 1, "👍": 0, "👎": 0, "😍": 0, "😴": 0 },
    });

    // Same player, same prompt, same reaction again — un-reacts rather
    // than incrementing a second time.
    socket.send(JSON.stringify({ type: "react-to-prompt", roomId, promptId, playerId: carolId, reaction: "😂" }));
    expect(await nextMessage(socket)).toEqual({
      type: "prompt-reaction-updated",
      roomId,
      promptId,
      counts: { "😂": 0, "👍": 0, "👎": 0, "😍": 0, "😴": 0 },
    });

    socket.close();
  });

  it("errors reacting to a prompt that doesn't exist in the room", async () => {
    const { roomId } = await createRoom("Host");
    const playerId = (await addPlayer(roomId, "Aunt Carol")) as string;
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 1);

    socket.send(JSON.stringify({ type: "react-to-prompt", roomId, promptId: "no-such-prompt", playerId, reaction: "😂" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such prompt in this room" });
    socket.close();
  });

  it("errors reacting to a prompt in a room that doesn't exist", async () => {
    const socket = connect("no-such-room");
    await open(socket);
    await nextMessage(socket); // the connect-time "no such room" error

    socket.send(
      JSON.stringify({ type: "react-to-prompt", roomId: "no-such-room", promptId: "prompt-1", playerId: "whoever", reaction: "😂" }),
    );

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such room" });
    socket.close();
  });

  it("answers status-check with the room's current latestEventNumber, to just that socket, without broadcasting anything to a watcher", async () => {
    const { roomId } = await createRoom("Host");
    const playerId = (await addPlayer(roomId, "Aunt Carol")) as string;
    const { promptId } = (await submitPrompt(roomId, playerId, "A rubber chicken")) as { promptId: string };
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 1);

    const watcherSocket = connect(roomId);
    await open(watcherSocket);
    await expectInitialSnapshot(watcherSocket, roomId, 1);

    socket.send(JSON.stringify({ type: "status-check", roomId }));
    const reply = await nextMessage(socket);
    expect(reply.type).toBe("status-check-result");
    if (reply.type === "status-check-result") {
      expect(reply.roomId).toBe(roomId);
      expect(reply.latestEventNumber).toBeGreaterThan(0); // at least "room-created" by now
    }

    // Confirm the watcher got nothing from that — the next thing it
    // actually does receive is this unrelated broadcast, not a leaked
    // status-check-result.
    watcherSocket.send(JSON.stringify({ type: "react-to-prompt", roomId, promptId, playerId, reaction: "😂" }));
    const watcherNext = await nextMessage(watcherSocket);
    expect(watcherNext.type).toBe("prompt-reaction-updated");

    socket.close();
    watcherSocket.close();
  });

  it("the latestEventNumber a status-check reports goes up after a real action, and room-state carries the same number", async () => {
    const { roomId } = await createRoom("Host");
    const socket = connect(roomId);
    await open(socket);
    await expectInitialSnapshot(socket, roomId, 0);

    socket.send(JSON.stringify({ type: "status-check", roomId }));
    const before = await nextMessage(socket);
    if (before.type !== "status-check-result") throw new Error("expected status-check-result");

    socket.send(JSON.stringify({ type: "join-room", roomId, displayName: "A Player" }));
    await nextMessage(socket); // "joined"
    const roomState = await nextMessage(socket);
    if (roomState.type !== "room-state") throw new Error("expected room-state");
    expect(roomState.state.latestEventNumber).toBeGreaterThan(before.latestEventNumber);

    socket.send(JSON.stringify({ type: "status-check", roomId }));
    const after = await nextMessage(socket);
    if (after.type !== "status-check-result") throw new Error("expected status-check-result");
    expect(after.latestEventNumber).toBe(roomState.state.latestEventNumber);

    socket.close();
  });

  it("errors a status-check for a room that doesn't exist", async () => {
    const socket = connect("no-such-room");
    await open(socket);
    await nextMessage(socket); // the connect-time "no such room" error

    socket.send(JSON.stringify({ type: "status-check", roomId: "no-such-room" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such room" });
    socket.close();
  });

  it("errors starting a room that doesn't exist", async () => {
    const socket = connect("no-such-room");
    await open(socket);
    await nextMessage(socket); // the connect-time "no such room" error

    socket.send(JSON.stringify({ type: "start-game", roomId: "no-such-room", playerId: "whoever" }));

    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "no such room" });
    socket.close();
  });
});
