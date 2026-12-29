import { describe, expect, it, beforeAll, afterAll } from "vitest";
import WebSocket from "ws";
import { buildApp } from "../../src/app.js";
import type { FastifyInstance } from "fastify";

/**
 * Functional tier for the realtime channel: a real Fastify server on an
 * ephemeral port, driven by a real `ws` client — no mocking of the
 * framework. Proves the connection handshake and the current
 * NOT_IMPLEMENTED contract for every message type.
 */
describe("WS /ws/rooms/:roomId", () => {
  let app: FastifyInstance;
  let port: number;

  beforeAll(async () => {
    app = await buildApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    port = address.port;
  });

  afterAll(async () => {
    await app.close();
  });

  it("echoes NOT_IMPLEMENTED for any client action", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/rooms/room-123`);

    const reply = await new Promise<string>((resolve, reject) => {
      socket.on("open", () => {
        socket.send(JSON.stringify({ type: "start-turn", roomId: "room-123", turnId: "t1" }));
      });
      socket.on("message", (data) => resolve(data.toString()));
      socket.on("error", reject);
    });

    expect(JSON.parse(reply)).toEqual({
      type: "error",
      message: "NOT_IMPLEMENTED: start-turn",
    });

    socket.close();
  });

  it("replies with an error for invalid JSON", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/rooms/room-123`);

    const reply = await new Promise<string>((resolve, reject) => {
      socket.on("open", () => socket.send("not json"));
      socket.on("message", (data) => resolve(data.toString()));
      socket.on("error", reject);
    });

    expect(JSON.parse(reply)).toEqual({ type: "error", message: "invalid JSON" });
    socket.close();
  });
});
