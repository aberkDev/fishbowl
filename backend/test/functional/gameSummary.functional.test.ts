import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";
import {
  addPlayer,
  createRoom,
  getGameSummary,
  recordPromptReaction,
  recordPropsGiven,
  setPlayerTeam,
  startGame,
  submitPrompt,
} from "../../src/rooms/roomService.js";
import type { FastifyInstance } from "fastify";
import { makeWsTestHelpers } from "./wsTestHelpers.js";

/**
 * The end-of-game recap (GameSummaryProjection / GET /rooms/:roomId/results
 * — see roomService.ts's getGameSummary). Drives a real, minimal game over
 * the actual WS turn-by-turn contract (same style as gameEngine.functional
 * .test.ts) rather than inserting fixture rows directly, so this proves the
 * real event/turn data the engine produces is what the summary reads back.
 */
describe("end-of-game summary", () => {
  let app: FastifyInstance;
  let port: number;
  let container: StartedMongoDBContainer;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    await connectMongo(`${container.getConnectionString()}?directConnection=true`);

    process.env.TURN_TIMER_TEST_MS = "600000";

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

  it("returns null for a room that doesn't exist", async () => {
    expect(await getGameSummary("no-such-room")).toBeNull();
  });

  it("scores MVP from the winning team even when a losing-team player has more points overall, and attributes prompt-reaction highlights to their authors", async () => {
    const { roomId } = await createRoom("Host");
    const carolId = (await addPlayer(roomId, "Aunt Carol"))!;
    const bobId = (await addPlayer(roomId, "Uncle Bob"))!;
    await setPlayerTeam(roomId, carolId, "team-1");
    await setPlayerTeam(roomId, bobId, "team-2");

    // 5 prompts in round 1's pool: enough for Carol to clue-give 3 correct
    // guesses, then get dealt a 4th that's still in hand (unresolved) when
    // her turn times out — requeued, not lost (see gameEngine.ts's
    // handleTimeout), so it's still there for Bob's turn alongside the
    // 5th prompt that was never dealt to anyone yet. That leaves Bob 2
    // prompts to clue-give, not 1, so his final score below reflects both.
    const { promptId: chickenId } = (await submitPrompt(roomId, carolId, "A rubber chicken")) as { promptId: string };
    await submitPrompt(roomId, carolId, "A garden gnome");
    await submitPrompt(roomId, carolId, "A pirate hat");
    const { promptId: discoId } = (await submitPrompt(roomId, bobId, "A disco ball")) as { promptId: string };
    await submitPrompt(roomId, bobId, "A kazoo");
    await startGame(roomId, carolId);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket); // initial room-state

    // Carol clue-gives first, deliberately slower to start than Bob below —
    // proves fastestStart isn't just "whoever went first". Her turn's
    // timer is set generously short (but long enough for 2 mark-corrects)
    // right before it starts, since the timer's duration is captured once
    // at start-turn time — restoring the env var right after is safe, see
    // gameEngine.functional.test.ts's timeout test for why that ordering
    // doesn't race the timer itself.
    await new Promise((resolve) => setTimeout(resolve, 300));
    process.env.TURN_TIMER_TEST_MS = "2000";
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: carolId }));
    const carolFirstPrompt = await nextMessage(socket);
    if (carolFirstPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state
    process.env.TURN_TIMER_TEST_MS = "600000";

    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: carolId, turnId: carolFirstPrompt.turnId }));
    await nextMessage(socket); // prompt-resolved
    const carolSecondPrompt = await nextMessage(socket);
    if (carolSecondPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // room-state

    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: carolId, turnId: carolSecondPrompt.turnId }));
    await nextMessage(socket); // prompt-resolved
    const carolThirdPrompt = await nextMessage(socket);
    if (carolThirdPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // room-state

    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: carolId, turnId: carolThirdPrompt.turnId }));
    await nextMessage(socket); // prompt-resolved
    const carolFourthPrompt = await nextMessage(socket); // dealt, but she never gets to mark it — her turn times out first
    if (carolFourthPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // room-state (team-1: 3)

    // Carol's turn times out (she's clue-given 3 times already) and hands
    // off to Bob, team-2's only player. Her 4th, dealt-but-unresolved
    // prompt is requeued rather than lost, so Bob's turn has 2 prompts
    // left to clue-give: the one that was never dealt to anyone, plus
    // Carol's own requeued one.
    const turnEnded = await nextMessage(socket);
    expect(turnEnded).toMatchObject({ type: "turn-ended", reason: "timeout" });
    await nextMessage(socket); // room-state: now team-2's turn, waiting

    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: bobId }));
    const bobFirstPrompt = await nextMessage(socket);
    if (bobFirstPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state

    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: bobId, turnId: bobFirstPrompt.turnId }));
    await nextMessage(socket); // prompt-resolved
    const bobSecondPrompt = await nextMessage(socket); // Carol's requeued prompt, dealt right back around to Bob
    if (bobSecondPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // room-state

    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: bobId, turnId: bobSecondPrompt.turnId }));
    await nextMessage(socket); // prompt-resolved — round 1's queue is now empty, which ends the round too
    socket.close();

    // Despite this, Bob ends up with MORE points overall than Carol —
    // the summary's MVP must still come from team-1, the actual winner.
    for (let i = 0; i < 10; i++) {
      await recordPropsGiven(roomId, bobId);
    }

    // Reactions key off the promptId straight from submitPrompt — funniest/
    // most-disliked is about a submitted prompt's own reaction tally, not
    // whether it ever actually got dealt or guessed. Each reaction is now
    // capped at one per player, so distinct reactor ids stand in for a
    // crowd of different people each leaving their own tally.
    for (let i = 0; i < 3; i++) await recordPromptReaction(roomId, chickenId, `audience-${i}`, "😂");
    for (let i = 0; i < 2; i++) await recordPromptReaction(roomId, discoId, `audience-${i}`, "👎");

    const summary = await getGameSummary(roomId);
    expect(summary).not.toBeNull();
    if (!summary) return;

    expect(summary.scores).toEqual({ "team-1": 3, "team-2": 2 });
    expect(summary.winningTeamId).toBe("team-1");

    // Carol: 3 accepted prompts = 300. Bob: 2 accepted + 10 props = 400.
    expect(summary.standings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ playerId: carolId, points: 300, acceptedPrompts: 3, propsReceived: 0 }),
        expect.objectContaining({ playerId: bobId, points: 400, acceptedPrompts: 2, propsReceived: 10 }),
      ]),
    );

    // Bob out-scores Carol overall, but he's on the losing team — the MVP
    // search is restricted to team-1, the winner, so it's Carol regardless.
    expect(summary.mvp).toMatchObject({ playerId: carolId, points: 300 });

    expect(summary.funniestPrompt).toMatchObject({
      promptId: chickenId,
      authorPlayerId: carolId,
      authorDisplayName: "Aunt Carol",
    });
    expect(summary.funniestPrompt?.reactionCounts["😂"]).toBe(3);

    expect(summary.mostDislikedPrompt).toMatchObject({
      promptId: discoId,
      authorPlayerId: bobId,
      authorDisplayName: "Uncle Bob",
    });
    expect(summary.mostDislikedPrompt?.reactionCounts["👎"]).toBe(2);

    // Bob started the instant his turn opened; Carol deliberately waited
    // ~300ms before starting hers — the gap, not who went first or who
    // won, decides this.
    expect(summary.fastestStart).toMatchObject({ playerId: bobId, displayName: "Uncle Bob" });
    expect(summary.fastestStart!.seconds).toBeLessThan(0.3);

    const response = await app.inject({ method: "GET", url: `/rooms/${roomId}/results` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(summary);
  }, 10_000);

  it("falls back to the top scorer overall for MVP when the two teams tie", async () => {
    const { roomId } = await createRoom("Host");
    const carolId = (await addPlayer(roomId, "Aunt Carol"))!;
    const bobId = (await addPlayer(roomId, "Uncle Bob"))!;
    await setPlayerTeam(roomId, carolId, "team-1");
    await setPlayerTeam(roomId, bobId, "team-2");
    await submitPrompt(roomId, carolId, "A rubber chicken");
    await submitPrompt(roomId, carolId, "A garden gnome");
    await submitPrompt(roomId, bobId, "A disco ball");
    await startGame(roomId, carolId);

    const socket = connect(roomId);
    await open(socket);
    await nextMessage(socket);

    process.env.TURN_TIMER_TEST_MS = "1000";
    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: carolId }));
    const carolPrompt = await nextMessage(socket);
    if (carolPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state
    process.env.TURN_TIMER_TEST_MS = "600000";

    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: carolId, turnId: carolPrompt.turnId }));
    await nextMessage(socket); // prompt-resolved
    const carolSecondPrompt = await nextMessage(socket); // dealt, but never resolved — her turn times out below
    if (carolSecondPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // room-state

    await nextMessage(socket); // turn-ended (timeout) — hands to Bob; carolSecondPrompt is requeued for him
    await nextMessage(socket); // room-state

    socket.send(JSON.stringify({ type: "start-turn", roomId, playerId: bobId }));
    const bobPrompt = await nextMessage(socket);
    if (bobPrompt.type !== "your-prompt") throw new Error("expected your-prompt");
    await nextMessage(socket); // turn-started
    await nextMessage(socket); // room-state

    // Only one correct guess each — this test only cares about the 1-1
    // score tie, not whether round 1 itself goes on to actually complete.
    socket.send(JSON.stringify({ type: "mark-correct", roomId, playerId: bobId, turnId: bobPrompt.turnId }));
    await nextMessage(socket); // prompt-resolved
    socket.close();
    void carolSecondPrompt;

    // Scores tie 1-1 — no winning team — but Carol still out-points Bob
    // thanks to props, so she's still the sensible MVP to show.
    await recordPropsGiven(roomId, carolId);

    const summary = await getGameSummary(roomId);
    expect(summary).not.toBeNull();
    if (!summary) return;

    expect(summary.scores).toEqual({ "team-1": 1, "team-2": 1 });
    expect(summary.winningTeamId).toBeNull();
    expect(summary.mvp).toMatchObject({ playerId: carolId, points: 120 });
  }, 10_000);

  it("404s the REST endpoint for a room that doesn't exist", async () => {
    const response = await app.inject({ method: "GET", url: "/rooms/no-such-room/results" });
    expect(response.statusCode).toBe(404);
  });
});
