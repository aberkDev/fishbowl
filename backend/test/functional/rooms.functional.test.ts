import { describe, expect, it, beforeAll, afterAll, afterEach } from "vitest";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";
import { addPlayer, createRoom, getRoomState, setPlayerTeam, startGame, submitPrompt } from "../../src/rooms/roomService.js";
import { resolvePrompt, startTurn } from "../../src/rooms/gameEngine.js";

describe("POST /rooms", () => {
  let container: StartedMongoDBContainer;
  const originalFlags = process.env.FEATURE_FLAGS_ENABLED;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    // The container runs as a single-node replica set; without
    // directConnection the driver's SDAM discovery tries to reach the
    // replica set member by its internal container hostname, which isn't
    // resolvable from outside Docker's network.
    await connectMongo(`${container.getConnectionString()}?directConnection=true`);
  }, 60_000);

  afterAll(async () => {
    await disconnectMongo();
    await container.stop();
  });

  afterEach(() => {
    process.env.FEATURE_FLAGS_ENABLED = originalFlags;
  });

  it("rejects a request with no host bearer token", async () => {
    delete process.env.FEATURE_FLAGS_ENABLED;
    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/rooms",
      payload: { hostDisplayName: "Grandma" },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("creates a room with a join code when auth is disabled", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/rooms",
      payload: { hostDisplayName: "Grandma" },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(typeof body.roomId).toBe("string");
    expect(body.joinCode).toMatch(/^[A-Z2-9]{4}$/);
    await app.close();
  });

  it("resolves a join code to its roomId", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const app = await buildApp();
    const created = await app.inject({
      method: "POST",
      url: "/rooms",
      payload: { hostDisplayName: "Grandpa" },
    });
    const { roomId, joinCode } = created.json();

    const resolved = await app.inject({ method: "GET", url: `/rooms/by-code/${joinCode}` });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json()).toEqual({ roomId });

    // Case-insensitive, since people read codes aloud/type them lowercase.
    const resolvedLower = await app.inject({ method: "GET", url: `/rooms/by-code/${joinCode.toLowerCase()}` });
    expect(resolvedLower.statusCode).toBe(200);

    await app.close();
  });

  it("404s on an unknown join code", async () => {
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/rooms/by-code/ZZZZ" });
    expect(response.statusCode).toBe(404);
    await app.close();
  });
});

describe("POST /rooms/:roomId/cancel", () => {
  let container: StartedMongoDBContainer;
  const originalFlags = process.env.FEATURE_FLAGS_ENABLED;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    await connectMongo(`${container.getConnectionString()}?directConnection=true`);
  }, 60_000);

  afterAll(async () => {
    await disconnectMongo();
    await container.stop();
  });

  afterEach(() => {
    process.env.FEATURE_FLAGS_ENABLED = originalFlags;
  });

  it("rejects cancelling with no host bearer token", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const app = await buildApp();
    const created = await app.inject({ method: "POST", url: "/rooms", payload: { hostDisplayName: "Grandma" } });
    const { roomId } = created.json();

    delete process.env.FEATURE_FLAGS_ENABLED;
    const response = await app.inject({ method: "POST", url: `/rooms/${roomId}/cancel` });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("cancels a room, after which it's no longer resolvable by join code", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const app = await buildApp();
    const created = await app.inject({ method: "POST", url: "/rooms", payload: { hostDisplayName: "Grandma" } });
    const { roomId, joinCode } = created.json();

    const cancelled = await app.inject({ method: "POST", url: `/rooms/${roomId}/cancel` });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toEqual({ cancelled: true });

    const resolved = await app.inject({ method: "GET", url: `/rooms/by-code/${joinCode}` });
    expect(resolved.statusCode).toBe(404);
    await app.close();
  });

  it("404s cancelling a room that doesn't exist", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const app = await buildApp();
    const response = await app.inject({ method: "POST", url: "/rooms/no-such-room/cancel" });
    expect(response.statusCode).toBe(404);
    await app.close();
  });
});

describe("POST /rooms/:roomId/skip-waiting-turn", () => {
  let container: StartedMongoDBContainer;
  const originalFlags = process.env.FEATURE_FLAGS_ENABLED;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    await connectMongo(`${container.getConnectionString()}?directConnection=true`);
  }, 60_000);

  afterAll(async () => {
    await disconnectMongo();
    await container.stop();
  });

  afterEach(() => {
    process.env.FEATURE_FLAGS_ENABLED = originalFlags;
  });

  /** Team-1 players are added first, so team1Ids[0] is always also the first player overall — the one allowed to call startGame. */
  async function setUpRoomInProgress(team1Names: string[], team2Names: string[]): Promise<{ roomId: string; team1Ids: string[]; team2Ids: string[] }> {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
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
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await startGame(roomId, team1Ids[0]);
    return { roomId, team1Ids, team2Ids };
  }

  it("rejects skipping with no host bearer token", async () => {
    const { roomId } = await setUpRoomInProgress(["Aunt Carol"], ["Uncle Bob"]);
    delete process.env.FEATURE_FLAGS_ENABLED;
    const app = await buildApp();
    const response = await app.inject({ method: "POST", url: `/rooms/${roomId}/skip-waiting-turn` });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("404s a room with no turn waiting to start", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const app = await buildApp();
    const response = await app.inject({ method: "POST", url: "/rooms/no-such-room/skip-waiting-turn" });
    expect(response.statusCode).toBe(404);
    await app.close();
  });

  it("hands the waiting turn to the next player on the SAME team, not the other team", async () => {
    const { roomId, team1Ids } = await setUpRoomInProgress(["Aunt Carol", "Grandpa Joe"], ["Uncle Bob"]);
    const app = await buildApp();

    const response = await app.inject({ method: "POST", url: `/rooms/${roomId}/skip-waiting-turn` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ skipped: true, clueGiverPlayerId: team1Ids[1] });

    const state = await getRoomState(roomId);
    expect(state?.activeTurn).toMatchObject({
      teamId: "team-1", // still team-1's turn — a host skip isn't a timeout, it doesn't hand off to the other team
      clueGiverPlayerId: team1Ids[1],
      startedAt: null,
    });
    await app.close();
  });

  it("reopens for the same player when their team has nobody else to hand off to", async () => {
    const { roomId, team1Ids } = await setUpRoomInProgress(["Aunt Carol"], ["Uncle Bob"]);
    const app = await buildApp();

    const response = await app.inject({ method: "POST", url: `/rooms/${roomId}/skip-waiting-turn` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ skipped: true, clueGiverPlayerId: team1Ids[0] });
    await app.close();
  });

  it("409s once the designated clue-giver has already started — too late to skip the player, not the prompt", async () => {
    const { roomId, team1Ids } = await setUpRoomInProgress(["Aunt Carol"], ["Uncle Bob"]);
    await startTurn(roomId, team1Ids[0]);

    const app = await buildApp();
    const response = await app.inject({ method: "POST", url: `/rooms/${roomId}/skip-waiting-turn` });
    expect(response.statusCode).toBe(409);
    await app.close();
  });
});

describe("POST /rooms/:roomId/adjust-score", () => {
  let container: StartedMongoDBContainer;
  const originalFlags = process.env.FEATURE_FLAGS_ENABLED;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    await connectMongo(`${container.getConnectionString()}?directConnection=true`);
  }, 60_000);

  afterAll(async () => {
    await disconnectMongo();
    await container.stop();
  });

  afterEach(() => {
    process.env.FEATURE_FLAGS_ENABLED = originalFlags;
  });

  /** Team-1 players are added first, so team1Ids[0] is always also the first player overall — the one allowed to call startGame. */
  async function setUpRoomInProgress(team1Names: string[], team2Names: string[]): Promise<{ roomId: string; team1Ids: string[]; team2Ids: string[] }> {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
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
    await submitPrompt(roomId, team1Ids[0], "A rubber chicken");
    await startGame(roomId, team1Ids[0]);
    return { roomId, team1Ids, team2Ids };
  }

  /** One submitted prompt is enough to end each round on the very first correct guess — drives all 3 rounds to "completed" directly through the engine, without a real socket. */
  async function completeMinimalGame(roomId: string, clueGiverId: string): Promise<void> {
    for (let round = 0; round < 3; round++) {
      const started = await startTurn(roomId, clueGiverId);
      if (!started.ok) throw new Error("expected startTurn to succeed");
      await resolvePrompt(roomId, clueGiverId, started.turnId, "correct");
    }
  }

  it("rejects adjusting with no host bearer token", async () => {
    const { roomId } = await setUpRoomInProgress(["Aunt Carol"], ["Uncle Bob"]);
    delete process.env.FEATURE_FLAGS_ENABLED;
    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/adjust-score`,
      payload: { teamId: "team-1", delta: -1 },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("404s a room that doesn't exist", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/rooms/no-such-room/adjust-score",
      payload: { teamId: "team-1", delta: -1 },
    });
    expect(response.statusCode).toBe(404);
    await app.close();
  });

  it("409s while the room is still in the lobby — there's no in-progress score yet to correct", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "auth-disabled";
    const { roomId } = await createRoom("Host");
    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/adjust-score`,
      payload: { teamId: "team-1", delta: -1 },
    });
    expect(response.statusCode).toBe(409);
    await app.close();
  });

  it("409s once the game is completed — the final score shouldn't move after the fact", async () => {
    const { roomId, team1Ids } = await setUpRoomInProgress(["Aunt Carol"], ["Uncle Bob"]);
    await completeMinimalGame(roomId, team1Ids[0]);
    expect((await getRoomState(roomId))?.status).toBe("completed");

    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/adjust-score`,
      payload: { teamId: "team-1", delta: -1 },
    });
    expect(response.statusCode).toBe(409);
    await app.close();
  });

  it("applies a -1 penalty, clamped at zero rather than going negative", async () => {
    const { roomId } = await setUpRoomInProgress(["Aunt Carol"], ["Uncle Bob"]);

    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/adjust-score`,
      payload: { teamId: "team-2", delta: -1 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ scores: { "team-1": 0, "team-2": 0 } }); // clamped — team-2 started at 0, can't go negative

    const state = await getRoomState(roomId);
    expect(state?.scores).toEqual({ "team-1": 0, "team-2": 0 });
    await app.close();
  });

  it("applies a +1 correction, and a -1 penalty clamps at zero rather than going negative", async () => {
    const { roomId, team1Ids } = await setUpRoomInProgress(["Aunt Carol", "Grandpa Joe"], ["Uncle Bob"]);
    const app = await buildApp();

    const bonus = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/adjust-score`,
      payload: { teamId: "team-2", delta: 1 },
    });
    expect(bonus.statusCode).toBe(200);
    expect(bonus.json()).toEqual({ scores: { "team-1": 0, "team-2": 1 } });

    const penalty = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/adjust-score`,
      payload: { teamId: "team-1", delta: -1 },
    });
    expect(penalty.statusCode).toBe(200);
    // team-1 started at 0 — a penalty clamps at zero instead of -1.
    expect(penalty.json()).toEqual({ scores: { "team-1": 0, "team-2": 1 } });

    const state = await getRoomState(roomId);
    expect(state?.scores).toEqual({ "team-1": 0, "team-2": 1 });

    void team1Ids;
    await app.close();
  });
});
