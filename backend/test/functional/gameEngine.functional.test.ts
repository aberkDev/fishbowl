import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";
import { addPlayer, createRoom, setPlayerTeam, startGame, submitPrompt } from "../../src/rooms/roomService.js";
import type { FastifyInstance } from "fastify";
import { makeWsTestHelpers } from "./wsTestHelpers.js";

/**
 * Round-by-round, turn-by-turn gameplay (round 1 taboo / round 2
 * charades / round 3 one-word) — see backend/src/rooms/gameEngine.ts.
 * Setup (players/teams/prompts) goes straight through roomService calls
 * rather than the WS join flow, since that path is already covered by
 * gameSocket.functional.test.ts and would just add noise here; only the
 * actual turn actions under test (start-turn/mark-correct/mark-skip) go
 * over a real socket, since that's the real contract being proven.
 *
 * TURN_TIMER_TEST_MS defaults very high here so no turn's real timer
 * fires by accident mid-test; the one test that needs a timeout to
 * actually fire lowers it immediately before that one start-turn call,
 * then restores it — see that test for why that ordering is safe.
 */
describe("round-by-round gameplay", () => {
  let app: FastifyInstance;
  let port: number;
  let container: StartedMongoDBContainer;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    await connectMongo(`${container.getConnectionString()}?directConnection=true`);

    process.env.TURN_TIMER_TEST_MS = "600000"; // 10 minutes — effectively "never" within a test

    app = await buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    port = address.port;
  }, 60_000);

  afterAll(async () => {
    delete process.env.TURN_TIMER_TEST_MS;
    await app.close();
    await disconnectMongo();
    await container.stop();
  });

  const { connect, open, nextMessage } = makeWsTestHelpers(() => port);

  /** Team-1 players are added first, so team1Ids[0] is always also the first player overall — the one allowed to call startGame. */
  async function setUpRoom(team1Names: string[], team2Names: string[]): Promise<{ roomId: string; team1Ids: string[]; team2Ids: string[] }> {
    const { roomId } = await createRoom("Host");
    const team1Ids: string[] = [];
    for (const name of team1Names) {
      const id = (await addPlayer(roomId, name))!;
      await setPlayerTeam(roomId, id, "team-1");
      team1Ids.push(id);
    }
    const team2Ids: string[] = [];
    for (const name of team2Names) {
      const id = (await addPlayer(roomId, name))!;
      await setPlayerTeam(roomId, id, "team-2");
      team2Ids.push(id);
    }
    return { roomId, team1Ids, team2Ids };
  }

  it("opens round 1 with team-1's first player as the designated (not-yet-started) clue-giver", async () => {
    const { roomId, team1Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");

    const result = await startGame(roomId, team1Ids[0]);
    expect(result).toBe("ok");

    const socket = connect(roomId);
    await open(socket);
    const snapshot = await nextMessage(socket);
    expect(snapshot.type).toBe("room-state");
    if (snapshot.type !== "room-state") throw new Error("expected room-state");
    expect(snapshot.state.currentRound).toBe(1);
    expect(snapshot.state.activeTurn).toMatchObject({
      round: 1,
      teamId: "team-1",
      clueGiverPlayerId: team1Ids[0],
      startedAt: null,
      endsAt: null,
      secondsAllotted: 45,
      skipsRemaining: 1,
    });
    socket.close();
  });

  it("lets the designated clue-giver start their turn, privately revealing a prompt and starting the clock for everyone", async () => {
    const { roomId, team1Ids, team2Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await submitPrompt(roomId, team1Ids[0], "A garden gnome");
    await startGame(roomId, team1Ids[0]);

    const clueGiverSocket = connect(roomId);
    await open(clueGiverSocket);
    await nextMessage(clueGiverSocket); // initial room-state snapshot

    const watcherSocket = connect(roomId); // e.g. the TV — never sent a playerId at all
    await open(watcherSocket);
    await nextMessage(watcherSocket);

    clueGiverSocket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));

    const yourPrompt = await nextMessage(clueGiverSocket);
    expect(yourPrompt.type).toBe("your-prompt");
    if (yourPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    expect(["A rubber chicken", "A garden gnome"]).toContain(yourPrompt.text);

    // Nobody else — not even the other team's own player — gets the text.
    const watcherTurnStarted = await nextMessage(watcherSocket);
    expect(watcherTurnStarted).toMatchObject({ type: "turn-started", roomId, round: 1, teamId: "team-1", clueGiverPlayerId: team1Ids[0] });
    expect(JSON.stringify(watcherTurnStarted)).not.toContain(yourPrompt.text);

    const clueGiverTurnStarted = await nextMessage(clueGiverSocket);
    expect(clueGiverTurnStarted.type).toBe("turn-started");

    const roomStateAfterStart = await nextMessage(clueGiverSocket);
    expect(roomStateAfterStart.type).toBe("room-state");
    if (roomStateAfterStart.type === "room-state") {
      expect(roomStateAfterStart.state.activeTurn?.startedAt).not.toBeNull();
      expect(roomStateAfterStart.state.activeTurn?.promptsRemainingInRound).toBe(2);
    }

    void team2Ids;
    clueGiverSocket.close();
    watcherSocket.close();
  });

  it("rejects start-turn from anyone other than the designated clue-giver", async () => {
    const { roomId, team1Ids, team2Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket);

    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team2Ids[0] }));
    const reply = await nextMessage(socket);
    expect(reply).toEqual({ type: "error", message: "it's not your turn" });
    socket.close();
  });

  it("marks a prompt correct, scores the clue-giver's team, and deals the next prompt", async () => {
    const { roomId, team1Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await submitPrompt(roomId, team1Ids[0], "A garden gnome");
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket); // snapshot
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));
    const firstPrompt = await nextMessage(socket);
    if (firstPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state

    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId: firstPrompt.turnId }));

    const resolved = await nextMessage(socket);
    expect(resolved).toEqual({
      type: "prompt-resolved",
      roomId,
      turnId: firstPrompt.turnId,
      promptId: firstPrompt.promptId,
      outcome: "correct",
      text: firstPrompt.text,
    });

    const nextPrompt = await nextMessage(socket);
    expect(nextPrompt.type).toBe("your-prompt");
    if (nextPrompt.type === "your-prompt") {
      expect(nextPrompt.promptId).not.toBe(firstPrompt.promptId);
    }

    const roomState = await nextMessage(socket);
    expect(roomState.type).toBe("room-state");
    if (roomState.type === "room-state") {
      expect(roomState.state.scores).toEqual({ "team-1": 1, "team-2": 0 });
      expect(roomState.state.activeTurn?.promptsRemainingInRound).toBe(1);
    }
    socket.close();
  });

  it("requeues a skipped prompt at the back rather than losing it, and allows exactly one skip per turn", async () => {
    const { roomId, team1Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await submitPrompt(roomId, team1Ids[0], "A garden gnome");
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket);
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));
    const firstPrompt = await nextMessage(socket);
    if (firstPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state

    socket.send(JSON.stringify({ type: "mark-skip", roomId, playerId: team1Ids[0], turnId: firstPrompt.turnId }));

    const resolved = await nextMessage(socket);
    expect(resolved).toEqual({
      type: "prompt-resolved",
      roomId,
      turnId: firstPrompt.turnId,
      promptId: firstPrompt.promptId,
      outcome: "skipped",
      text: undefined,
    });

    const secondPrompt = await nextMessage(socket);
    if (secondPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    expect(secondPrompt.promptId).not.toBe(firstPrompt.promptId); // the other prompt comes up first, not an immediate repeat

    const roomStateAfterSkip = await nextMessage(socket);
    if (roomStateAfterSkip.type === "room-state") {
      expect(roomStateAfterSkip.state.activeTurn?.skipsRemaining).toBe(0);
    }

    // The skip was already spent this turn — a second one is rejected.
    socket.send(JSON.stringify({ type: "mark-skip", roomId, playerId: team1Ids[0], turnId: firstPrompt.turnId }));
    const rejected = await nextMessage(socket);
    expect(rejected).toEqual({ type: "error", message: "no skips left this turn" });
    socket.close();
  });

  it("ends a round immediately when its last prompt is guessed mid-turn, carrying the clue-giver's remaining time into the next round", async () => {
    const { roomId, team1Ids, team2Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken"); // exactly one prompt — round 1 ends on the very first correct guess
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket);
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));
    const onlyPrompt = await nextMessage(socket);
    if (onlyPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state

    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId: onlyPrompt.turnId }));

    await nextMessage(socket); // prompt-resolved
    const turnEnded = await nextMessage(socket);
    expect(turnEnded).toEqual({ type: "turn-ended", roomId, turnId: onlyPrompt.turnId, reason: "round-complete" });
    const roundEnded = await nextMessage(socket);
    expect(roundEnded).toEqual({ type: "round-ended", roomId, round: 1 });

    const roomState = await nextMessage(socket);
    expect(roomState.type).toBe("room-state");
    if (roomState.type === "room-state") {
      expect(roomState.state.currentRound).toBe(2);
      expect(roomState.state.status).toBe("in-progress");
      // Forced continuation: same team, same player, not yet started, and
      // allotted whatever time they had left rather than a fresh 45s.
      expect(roomState.state.activeTurn).toMatchObject({
        round: 2,
        teamId: "team-1",
        clueGiverPlayerId: team1Ids[0],
        startedAt: null,
      });
      expect(roomState.state.activeTurn!.secondsAllotted).toBeGreaterThan(40);
      expect(roomState.state.activeTurn!.secondsAllotted).toBeLessThanOrEqual(45);
    }

    void team2Ids;
    socket.close();
  });

  it("plays a minimal game through all 3 rounds to completion", async () => {
    const { roomId, team1Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken"); // one prompt is enough to prove every round transition
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket);

    for (const expectedRound of [1, 2, 3] as const) {
      socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));
      const prompt = await nextMessage(socket);
      if (prompt.type !== "your-prompt") throw new Error("expected your-prompt");
      const turnStarted = await nextMessage(socket);
      expect(turnStarted).toMatchObject({ type: "turn-started", round: expectedRound });
      await nextMessage(socket); // room-state

      socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId: prompt.turnId }));
      await nextMessage(socket); // prompt-resolved
      await nextMessage(socket); // turn-ended (round-complete)
      const roundEnded = await nextMessage(socket);
      expect(roundEnded).toEqual({ type: "round-ended", roomId, round: expectedRound });

      if (expectedRound === 3) {
        const gameEnded = await nextMessage(socket);
        expect(gameEnded).toEqual({ type: "game-ended", roomId });
      }

      const roomState = await nextMessage(socket);
      if (roomState.type === "room-state") {
        if (expectedRound < 3) {
          expect(roomState.state.currentRound).toBe(expectedRound + 1);
          expect(roomState.state.status).toBe("in-progress");
        } else {
          expect(roomState.state.status).toBe("completed");
        }
      }
    }

    socket.close();
  });

  it("ends a turn by timeout and hands off to the other team's next player, without starting their turn for them", async () => {
    const { roomId, team1Ids, team2Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await submitPrompt(roomId, team1Ids[0], "A garden gnome");
    await submitPrompt(roomId, team1Ids[0], "A disco ball");
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket);

    process.env.TURN_TIMER_TEST_MS = "80"; // only this one turn's timer fires fast
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));

    await nextMessage(socket); // your-prompt
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state
    // Only safe to restore now — scheduleTurnTimer has definitely already
    // read (and captured) the low override above, since the broadcasts
    // it triggers are strictly after that read; restoring any earlier
    // risks a race against the server not having processed start-turn yet.
    process.env.TURN_TIMER_TEST_MS = "600000";

    const turnEnded = await nextMessage(socket);
    expect(turnEnded).toMatchObject({ type: "turn-ended", roomId, reason: "timeout" });

    const roomState = await nextMessage(socket);
    expect(roomState.type).toBe("room-state");
    if (roomState.type === "room-state") {
      expect(roomState.state.currentRound).toBe(1); // still round 1 — a timeout only ends the turn, never the round
      expect(roomState.state.activeTurn).toMatchObject({
        round: 1,
        teamId: "team-2",
        clueGiverPlayerId: team2Ids[0],
        startedAt: null,
        secondsAllotted: 45,
      });
    }
    socket.close();
  }, 10_000);
});
