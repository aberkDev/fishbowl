import { describe, expect, it, beforeAll, afterAll, afterEach } from "vitest";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";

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
