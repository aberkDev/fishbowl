import { startOtel, shutdownOtel } from "./observability/otel.js";

// OTEL must start before anything else is imported/instantiated so
// auto-instrumentation can patch Node's http/mongodb clients.
startOtel();

const { buildApp } = await import("./app.js");
const { connectMongo, disconnectMongo } = await import("./db/mongo.js");

const port = Number(process.env.PORT ?? 3000);

async function main(): Promise<void> {
  await connectMongo();
  const app = await buildApp();
  await app.listen({ port, host: "0.0.0.0" });

  const shutdown = async (): Promise<void> => {
    await app.close();
    await disconnectMongo();
    await shutdownOtel();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
