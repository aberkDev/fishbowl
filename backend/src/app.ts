import Fastify, { type FastifyInstance } from "fastify";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import websocket from "@fastify/websocket";
import cors from "@fastify/cors";
import { roomRoutes } from "./routes/rooms.js";
import { promptRoutes } from "./routes/prompts.js";
import { helloRoutes } from "./routes/hello.js";
import { gameSocketRoutes } from "./ws/gameSocket.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  await app.register(cors, { origin: true });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "Fishbowl API",
        description: "REST surface for the fishbowl party-game backend. Realtime play happens over WebSocket — see shared/contracts/wsMessages.md.",
        version: "0.1.0",
      },
      components: {
        securitySchemes: {
          googleIdToken: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
            description: "Google-issued OIDC ID token, validated against Google's JWKS. Host-only endpoints require this.",
          },
        },
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  await app.register(websocket);

  await app.register(roomRoutes);
  await app.register(promptRoutes);
  await app.register(helloRoutes);
  await app.register(gameSocketRoutes);

  return app;
}
