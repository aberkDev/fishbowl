import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";
import {
  addPlayer,
  createRoom,
  recordPromptReaction,
  setPlayerTeam,
  startGame,
  submitPrompt,
} from "../../src/rooms/roomService.js";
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

  it("works through a whole round's prompt pool exactly once each, with a skipped prompt coming back around rather than being lost", async () => {
    const { roomId, team1Ids, team2Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    const promptIds: string[] = [];
    // Split across both players — PROMPTS_PER_PLAYER caps any one player at 3.
    for (const [playerId, text] of [
      [team1Ids[0], "A rubber chicken"],
      [team1Ids[0], "A garden gnome"],
      [team2Ids[0], "A disco ball"],
      [team2Ids[0], "A kazoo"],
    ] as const) {
      const submitted = await submitPrompt(roomId, playerId, text);
      if (!submitted.ok) throw new Error("expected prompt to submit");
      promptIds.push(submitted.promptId);
    }
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket); // initial room-state

    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));
    let current = await nextMessage(socket);
    if (current.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state

    const correctOrder: string[] = [];
    const everSkipped = new Set<string>();
    let usedSkip = false;

    for (;;) {
      if (current.type !== "your-prompt") throw new Error("expected your-prompt");
      const { promptId, turnId } = current;

      if (!usedSkip) {
        // Only one skip is allowed per turn (SKIPS_PER_TURN), so this is
        // the one chance to prove a skipped prompt isn't lost — it must
        // still turn up again later and eventually be marked correct.
        usedSkip = true;
        everSkipped.add(promptId);
        socket.send(JSON.stringify({ type: "mark-skip", roomId, playerId: team1Ids[0], turnId }));

        const resolved = await nextMessage(socket);
        expect(resolved).toMatchObject({ type: "prompt-resolved", promptId, outcome: "skipped" });

        current = await nextMessage(socket); // the other prompt(s) come up first, never an immediate repeat
        if (current.type !== "your-prompt") throw new Error("expected your-prompt");
        expect(current.promptId).not.toBe(promptId);
        await nextMessage(socket); // room-state
        continue;
      }

      socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId }));
      const resolved = await nextMessage(socket);
      expect(resolved).toMatchObject({ type: "prompt-resolved", promptId, outcome: "correct" });
      correctOrder.push(promptId);

      const next = await nextMessage(socket);
      if (next.type === "your-prompt") {
        current = next;
        await nextMessage(socket); // room-state
        continue;
      }

      expect(next).toEqual({ type: "turn-ended", roomId, turnId, reason: "round-complete" });
      const roundEnded = await nextMessage(socket);
      expect(roundEnded).toEqual({ type: "round-ended", roomId, round: 1 });
      await nextMessage(socket); // room-state (round 2's forced-continuation turn)
      break;
    }

    // Every submitted prompt was eventually accepted, exactly once each —
    // the skipped one came back around instead of being lost, and no
    // prompt (skipped or not) was ever dealt out and accepted twice.
    expect(everSkipped.size).toBeGreaterThan(0);
    expect(correctOrder).toHaveLength(promptIds.length);
    expect(new Set(correctOrder).size).toBe(promptIds.length);
    expect(new Set(correctOrder)).toEqual(new Set(promptIds));
    for (const id of everSkipped) expect(correctOrder).toContain(id);

    socket.close();
  });

  it("rebuilds acceptedPromptsThisRound for a client that (re)connects mid-round, so a refresh or dropped socket doesn't lose it", async () => {
    const { roomId, team1Ids, team2Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    const promptIds: string[] = [];
    for (const [playerId, text] of [
      [team1Ids[0], "A rubber chicken"],
      [team1Ids[0], "A garden gnome"],
      [team2Ids[0], "A disco ball"],
    ] as const) {
      const submitted = await submitPrompt(roomId, playerId, text);
      if (!submitted.ok) throw new Error("expected prompt to submit");
      promptIds.push(submitted.promptId);
    }
    await startGame(roomId, team1Ids[0]);

    const clueGiver = connect(roomId);
    await open(clueGiver);
    await nextMessage(clueGiver); // initial room-state

    clueGiver.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));
    let current = await nextMessage(clueGiver);
    if (current.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(clueGiver); // turn-started
    await nextMessage(clueGiver); // room-state

    // Accept the first prompt and react to it, leaving the second "in
    // hand" (dealt, not yet resolved) and the third still in the queue.
    clueGiver.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId: current.turnId }));
    const firstResolved = await nextMessage(clueGiver);
    if (firstResolved.type !== "prompt-resolved") throw new Error("expected prompt-resolved");
    const acceptedFirstId = firstResolved.promptId;
    current = await nextMessage(clueGiver); // your-prompt (second prompt)
    await nextMessage(clueGiver); // room-state
    await recordPromptReaction(roomId, acceptedFirstId, team2Ids[0], "😂");

    // A second client connecting now — standing in for a refreshed phone
    // or TV, or a dropped socket reconnecting — should see the accepted
    // prompt (with its reaction) right away, and nothing still in hand
    // or not yet dealt.
    const refreshed = connect(roomId);
    await open(refreshed);
    const snapshot = await nextMessage(refreshed);
    expect(snapshot.type).toBe("room-state");
    if (snapshot.type === "room-state") {
      expect(snapshot.state.currentRound).toBe(1);
      expect(snapshot.state.acceptedPromptsThisRound).toEqual([
        {
          promptId: acceptedFirstId,
          text: expect.any(String),
          reactionCounts: { "😂": 1, "👍": 0, "👎": 0, "😍": 0, "😴": 0 },
        },
      ]);
    }

    // Accepting the second prompt — the one that was only "in hand" when
    // the refreshed client connected — broadcasts to it too, and it
    // should now show up alongside the first, in acceptance order.
    if (current.type !== "your-prompt") throw new Error("expected your-prompt");
    const acceptedSecondId = current.promptId;
    clueGiver.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId: current.turnId }));
    await nextMessage(clueGiver); // prompt-resolved
    current = await nextMessage(clueGiver); // your-prompt (third/last prompt)
    await nextMessage(clueGiver); // room-state

    await nextMessage(refreshed); // prompt-resolved
    const snapshotAfterSecond = await nextMessage(refreshed); // room-state
    expect(snapshotAfterSecond.type).toBe("room-state");
    if (snapshotAfterSecond.type === "room-state") {
      expect(snapshotAfterSecond.state.acceptedPromptsThisRound?.map((p) => p.promptId)).toEqual([
        acceptedFirstId,
        acceptedSecondId,
      ]);
    }

    // Finishing the round (the last prompt) ends round 1 and opens round
    // 2 — which hasn't had anything accepted in it yet, so the list
    // resets to empty rather than carrying round 1's prompts forward.
    if (current.type !== "your-prompt") throw new Error("expected your-prompt");
    clueGiver.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId: current.turnId }));
    await nextMessage(clueGiver); // prompt-resolved
    await nextMessage(clueGiver); // turn-ended (round-complete)
    await nextMessage(clueGiver); // round-ended
    await nextMessage(clueGiver); // room-state

    await nextMessage(refreshed); // prompt-resolved
    await nextMessage(refreshed); // turn-ended
    await nextMessage(refreshed); // round-ended
    const roundTwoSnapshot = await nextMessage(refreshed); // room-state
    expect(roundTwoSnapshot.type).toBe("room-state");
    if (roundTwoSnapshot.type === "room-state") {
      expect(roundTwoSnapshot.state.currentRound).toBe(2);
      expect(roundTwoSnapshot.state.acceptedPromptsThisRound).toEqual([]);
    }

    void promptIds;
    clueGiver.close();
    refreshed.close();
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

  it("requeues the dealt-but-unresolved prompt on a timeout, instead of losing it from the round", async () => {
    const { roomId, team1Ids, team2Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await submitPrompt(roomId, team1Ids[0], "A garden gnome");
    await submitPrompt(roomId, team1Ids[0], "A disco ball");
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket); // initial room-state

    process.env.TURN_TIMER_TEST_MS = "80"; // only this one turn's timer fires fast
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));

    const carolsPrompt = await nextMessage(socket);
    expect(carolsPrompt.type).toBe("your-prompt");
    await nextMessage(socket); // turn-started

    const roomStateAfterStart = await nextMessage(socket);
    expect(roomStateAfterStart.type).toBe("room-state");
    if (roomStateAfterStart.type === "room-state") {
      // 2 still queued + the 1 just dealt to Carol — all 3 still in play.
      expect(roomStateAfterStart.state.activeTurn?.promptsRemainingInRound).toBe(3);
    }
    // Only safe to restore now — see the sibling timeout test above for why.
    process.env.TURN_TIMER_TEST_MS = "600000";

    const turnEnded = await nextMessage(socket);
    expect(turnEnded).toMatchObject({ type: "turn-ended", roomId, reason: "timeout" });

    const roomStateAfterTimeout = await nextMessage(socket);
    expect(roomStateAfterTimeout.type).toBe("room-state");
    if (roomStateAfterTimeout.type === "room-state") {
      expect(roomStateAfterTimeout.state.activeTurn).toMatchObject({ teamId: "team-2", clueGiverPlayerId: team2Ids[0] });
      // Carol's dealt-but-unresolved prompt went back into the round's
      // pool rather than vanishing — still all 3 in play.
      expect(roomStateAfterTimeout.state.activeTurn?.promptsRemainingInRound).toBe(3);
    }

    // Bob now plays the rest of the round out, guessing correctly every
    // time, to prove every one of the 3 submitted prompts — including
    // the one Carol had in hand when her clock ran out — is eventually
    // accepted exactly once, never lost and never repeated.
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team2Ids[0] }));
    let current = await nextMessage(socket);
    expect(current.type).toBe("your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state

    const acceptedOrder: string[] = [];
    for (;;) {
      if (current.type !== "your-prompt") throw new Error("expected your-prompt");
      const { promptId, turnId } = current;
      socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team2Ids[0], turnId }));

      const resolved = await nextMessage(socket);
      expect(resolved).toMatchObject({ type: "prompt-resolved", promptId, outcome: "correct" });
      acceptedOrder.push(promptId);

      const next = await nextMessage(socket);
      if (next.type === "your-prompt") {
        current = next;
        await nextMessage(socket); // room-state
        continue;
      }
      expect(next).toMatchObject({ type: "turn-ended", reason: "round-complete" });
      await nextMessage(socket); // round-ended
      break;
    }

    expect(acceptedOrder).toHaveLength(3);
    expect(new Set(acceptedOrder).size).toBe(3); // nothing repeated
    expect(acceptedOrder).toContain(carolsPrompt.type === "your-prompt" ? carolsPrompt.promptId : undefined); // Carol's own dealt prompt was never lost

    socket.close();
  }, 10_000);

  it("keeps all 6 prompts in the round when a whole turn times out with zero correct guesses", async () => {
    const { roomId, team1Ids, team2Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    // 6 prompts, split across both players since PROMPTS_PER_PLAYER caps
    // any one player at 3.
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await submitPrompt(roomId, team1Ids[0], "A garden gnome");
    await submitPrompt(roomId, team1Ids[0], "A disco ball");
    await submitPrompt(roomId, team2Ids[0], "A pirate hat");
    await submitPrompt(roomId, team2Ids[0], "A kazoo");
    await submitPrompt(roomId, team2Ids[0], "A lava lamp");
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket); // initial room-state

    process.env.TURN_TIMER_TEST_MS = "80"; // only this one turn's timer fires fast
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));

    await nextMessage(socket); // your-prompt
    await nextMessage(socket); // turn-started
    const roomStateAfterStart = await nextMessage(socket);
    expect(roomStateAfterStart.type).toBe("room-state");
    if (roomStateAfterStart.type === "room-state") {
      expect(roomStateAfterStart.state.activeTurn?.promptsRemainingInRound).toBe(6);
    }
    process.env.TURN_TIMER_TEST_MS = "600000";

    // Carol never marks anything correct or skipped — her whole turn just
    // runs out the clock while her one dealt prompt sits there unresolved.
    const turnEnded = await nextMessage(socket);
    expect(turnEnded).toMatchObject({ type: "turn-ended", roomId, reason: "timeout" });

    const roomStateAfterTimeout = await nextMessage(socket);
    expect(roomStateAfterTimeout.type).toBe("room-state");
    if (roomStateAfterTimeout.type === "room-state") {
      expect(roomStateAfterTimeout.state.scores).toEqual({ "team-1": 0, "team-2": 0 }); // zero correct guesses
      expect(roomStateAfterTimeout.state.activeTurn).toMatchObject({ teamId: "team-2", clueGiverPlayerId: team2Ids[0] });
      // All 6 still in play for the next turn — timing out a turn must
      // never remove a prompt from the round, even when none were ever
      // accepted.
      expect(roomStateAfterTimeout.state.activeTurn?.promptsRemainingInRound).toBe(6);
    }

    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team2Ids[0] }));
    await nextMessage(socket); // your-prompt
    await nextMessage(socket); // turn-started
    const bobsRoomState = await nextMessage(socket);
    expect(bobsRoomState.type).toBe("room-state");
    if (bobsRoomState.type === "room-state") {
      // Still all 6, re-randomized for Bob's own turn — none lost to
      // Carol's timeout, none duplicated either.
      expect(bobsRoomState.state.activeTurn?.promptsRemainingInRound).toBe(6);
    }

    socket.close();
  }, 10_000);

  it("rejects a second mark-correct for the same turn racing right behind the first, instead of double-resolving the same prompt", async () => {
    const { roomId, team1Ids } = await setUpRoom(["Aunt Carol"], ["Uncle Bob"]);
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await submitPrompt(roomId, team1Ids[0], "A garden gnome");
    await startGame(roomId, team1Ids[0]);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket); // initial room-state

    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: team1Ids[0] }));
    const dealt = await nextMessage(socket);
    expect(dealt.type).toBe("your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state
    if (dealt.type !== "your-prompt") throw new Error("expected your-prompt");

    // Two mark-correct calls for the exact same turn, sent back-to-back
    // with no wait in between — simulating an impatient double-tap that
    // lands before the first tap's own response has visibly changed
    // anything on screen. Without the atomic claim, both would read the
    // same stale currentPromptId and each independently resolve it: two
    // "prompt-correct" events, double the score, and this one prompt
    // showing up twice in the accepted list. The interleaving of the
    // winner's broadcasts (prompt-resolved/your-prompt/room-state) and
    // the loser's rejection isn't fixed, so collect every message this
    // single pair of calls produces and check the whole set instead of
    // one fixed position.
    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId: dealt.turnId }));
    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: team1Ids[0], turnId: dealt.turnId }));

    const messages = [await nextMessage(socket), await nextMessage(socket), await nextMessage(socket), await nextMessage(socket)];

    const resolved = messages.filter((m) => m.type === "prompt-resolved");
    expect(resolved).toHaveLength(1); // only one of the two calls actually resolved the prompt
    expect(resolved[0]).toMatchObject({ promptId: dealt.promptId, outcome: "correct" });

    const errors = messages.filter((m) => m.type === "error");
    expect(errors).toHaveLength(1); // the other was rejected, not silently duplicated
    expect(errors[0]).toMatchObject({ message: "no current prompt to resolve" });

    socket.close();
  }, 10_000);
});
