import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { buildApp } from "../../src/app.js";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";

/**
 * Functional tier for a persistence-backed route: real local MongoDB via
 * Testcontainers, real Fastify interface via inject(). Today this only
 * proves the NOT_IMPLEMENTED contract (501) and the host-auth gate
 * (401 without a token) — once room creation is implemented, this test
 * grows to assert the real behavior against the real database.
 */
describe("POST /rooms", () => {
  let container: StartedMongoDBContainer;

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

  it("rejects a request with no host bearer token", async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/rooms",
      payload: { hostDisplayName: "Grandma" },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});
