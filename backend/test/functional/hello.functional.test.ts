import { describe, expect, it, afterEach, afterAll } from "vitest";
import { buildApp } from "../../src/app.js";

/**
 * Functional tier: through the real Fastify interface via inject(), no
 * mocking of the framework itself. This endpoint has no persistence
 * dependency, so no Testcontainers needed here — see
 * test/functional/rooms.functional.test.ts for the Mongo-backed example.
 */
describe("GET /hello", () => {
  const originalEnv = process.env.FEATURE_FLAGS_ENABLED;

  afterEach(() => {
    process.env.FEATURE_FLAGS_ENABLED = originalEnv;
  });

  it("returns the greeting when the flag is enabled", async () => {
    process.env.FEATURE_FLAGS_ENABLED = "hello-world-greeting";
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/hello" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ message: "Hello, fishbowl!" });
    await app.close();
  });

  it("returns the fallback message when the flag is disabled", async () => {
    delete process.env.FEATURE_FLAGS_ENABLED;
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/hello" });
    expect(response.statusCode).toBe(200);
    expect(response.json().message).toContain("flag is off");
    await app.close();
  });
});
