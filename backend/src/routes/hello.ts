import type { FastifyInstance } from "fastify";
import { isEnabled } from "../flags/flags.js";

/**
 * The walking-skeleton endpoint. Proves, at Hello World scale: the feature
 * flag actually gates the response, and (once a real client ID exists)
 * host auth validates end to end. Not itself a game endpoint.
 */
export async function helloRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/hello",
    {
      schema: {
        description: "Walking-skeleton health/greeting endpoint, gated by a feature flag.",
        tags: ["skeleton"],
        response: {
          200: { type: "object", properties: { message: { type: "string" } } },
        },
      },
    },
    async (_request, reply) => {
      if (isEnabled("hello-world-greeting")) {
        reply.send({ message: "Hello, fishbowl!" });
      } else {
        reply.send({ message: "fishbowl backend is up (greeting flag is off)" });
      }
    },
  );
}
