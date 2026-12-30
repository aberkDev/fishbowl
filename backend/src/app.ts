import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import websocket from "@fastify/websocket";
import cors from "@fastify/cors";
import staticPlugin from "@fastify/static";
import { roomRoutes } from "./routes/rooms.js";
import { promptRoutes } from "./routes/prompts.js";
import { helloRoutes } from "./routes/hello.js";
import { gameSocketRoutes } from "./ws/gameSocket.js";

// Paths that are this backend's own API surface — everything else falls
// through to the frontend's static files (see registerFrontend below),
// since in production this one process serves both.
const API_PATH_PREFIXES = ["/hello", "/rooms", "/ws", "/docs"];

/**
 * In production the built frontend is copied into this image at
 * `<cwd>/public` (see the repo-root Dockerfile) and this process serves
 * it directly — one container, one deployable unit, no separate nginx.
 * In local dev that directory doesn't exist (the frontend runs on its
 * own via Vite instead), so this registers nothing and is a silent
 * no-op; `FRONTEND_DIST_DIR` overrides the path for anything else.
 */
async function registerFrontend(app: FastifyInstance): Promise<void> {
  const publicDir = process.env.FRONTEND_DIST_DIR ?? path.join(process.cwd(), "public");
  if (!fs.existsSync(publicDir)) {
    return;
  }

  await app.register(staticPlugin, { root: publicDir });

  app.setNotFoundHandler((request, reply) => {
    const isApiPath = API_PATH_PREFIXES.some((prefix) => request.url.startsWith(prefix));
    if (request.method === "GET" && !isApiPath) {
      // A client-side route (/, /host, /play, ...) — let the SPA's own
      // router handle it rather than 404ing.
      return reply.sendFile("index.html");
    }
    reply.code(404).send({ error: "Not Found" });
  });
}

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

  await registerFrontend(app);

  return app;
}
