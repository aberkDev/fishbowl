import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";
import { addPlayer, createRoom } from "../../src/rooms/roomService.js";
import type { FastifyInstance } from "fastify";

describe("POST /rooms/:roomId/prompts", () => {
  let app: FastifyInstance;
  let container: StartedMongoDBContainer;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    await connectMongo(`${container.getConnectionString()}?directConnection=true`);
    app = await buildApp();
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await disconnectMongo();
    await container.stop();
  });

  it("accepts a prompt and returns a promptId", async () => {
    const { roomId } = await createRoom("Host");
    const playerId = await addPlayer(roomId, "Aunt Carol");

    const response = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/prompts`,
      payload: { playerId, text: "A rubber chicken" },
    });

    expect(response.statusCode).toBe(201);
    expect(typeof response.json().promptId).toBe("string");
  });

  it("rejects a 4th prompt from the same player", async () => {
    const { roomId } = await createRoom("Host");
    const playerId = await addPlayer(roomId, "Uncle Bob");

    for (const text of ["one", "two", "three"]) {
      const ok = await app.inject({
        method: "POST",
        url: `/rooms/${roomId}/prompts`,
        payload: { playerId, text },
      });
      expect(ok.statusCode).toBe(201);
    }

    const fourth = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/prompts`,
      payload: { playerId, text: "four" },
    });
    expect(fourth.statusCode).toBe(409);
  });

  it("rejects a prompt from a player not in the room", async () => {
    const { roomId } = await createRoom("Host");

    const response = await app.inject({
      method: "POST",
      url: `/rooms/${roomId}/prompts`,
      payload: { playerId: "no-such-player", text: "A rubber chicken" },
    });
    expect(response.statusCode).toBe(400);
  });
});
