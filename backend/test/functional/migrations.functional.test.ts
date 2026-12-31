import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { MongoDBContainer, type StartedMongoDBContainer } from "@testcontainers/mongodb";
import { MongoClient } from "mongodb";
import { connectMongo, disconnectMongo } from "../../src/db/mongo.js";

/**
 * connectMongo() runs any pending migrations (see ../../migrations and
 * src/db/migrate.ts) before returning — this proves that wiring itself,
 * not just that the migration files are individually well-formed.
 * Each test below connects to its own database name within one shared
 * container (via a distinct path on the connection string), so an
 * earlier test's already-applied migrations/indexes never leak into a
 * later one that specifically wants a database migrations haven't
 * touched yet.
 */
describe("database migrations", () => {
  let container: StartedMongoDBContainer;
  let baseUri: string;

  beforeAll(async () => {
    container = await new MongoDBContainer("mongo:7").start();
    baseUri = container.getConnectionString();
  }, 60_000);

  afterAll(async () => {
    await container.stop();
  });

  function uriFor(dbName: string): string {
    return `${baseUri}/${dbName}?directConnection=true`;
  }

  it("creates every collection the app uses, even against a brand-new database", async () => {
    const db = await connectMongo(uriFor("migtest-collections"));
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining(["rooms", "players", "prompts", "rounds", "turns", "promptReactions", "events"]),
    );
    await disconnectMongo();
  });

  it("creates the expected indexes on every collection", async () => {
    const db = await connectMongo(uriFor("migtest-indexes"));
    const indexNamesOf = async (collectionName: string): Promise<string[]> =>
      (await db.collection(collectionName).indexes()).map((ix) => ix.name as string);

    expect(await indexNamesOf("rooms")).toEqual(expect.arrayContaining(["roomId_unique", "joinCode"]));
    expect(await indexNamesOf("players")).toEqual(
      expect.arrayContaining(["roomId_playerId_unique", "roomId_joinedAt", "roomId_teamId"]),
    );
    expect(await indexNamesOf("prompts")).toEqual(expect.arrayContaining(["roomId_promptId_unique", "roomId_playerId"]));
    expect(await indexNamesOf("rounds")).toEqual(expect.arrayContaining(["roomId_round_unique"]));
    expect(await indexNamesOf("turns")).toEqual(expect.arrayContaining(["turnId_unique"]));
    expect(await indexNamesOf("promptReactions")).toEqual(
      expect.arrayContaining(["roomId_promptId_playerId_reaction_unique"]),
    );
    expect(await indexNamesOf("events")).toEqual(expect.arrayContaining(["roomId", "roomId_type_payloadRound_at"]));
    await disconnectMongo();
  });

  it("enforces one reaction per player per emoji per prompt at the database level, not just in application code", async () => {
    const db = await connectMongo(uriFor("migtest-unique"));
    await db.collection("promptReactions").insertOne({ roomId: "room-x", promptId: "prompt-x", playerId: "player-x", reaction: "😂" });

    await expect(
      db.collection("promptReactions").insertOne({ roomId: "room-x", promptId: "prompt-x", playerId: "player-x", reaction: "😂" }),
    ).rejects.toThrow();

    await disconnectMongo();
  });

  it("dedupes any promptReactions documents left over from before the unique index existed, so migrating an already-populated database doesn't fail", async () => {
    const dbName = "migtest-dedupe";
    // Seed duplicates with a raw client, bypassing connectMongo (and
    // therefore its migrations) — this database has no unique index
    // yet, same as a real production database migrating for the first
    // time after this feature shipped.
    const rawClient = new MongoClient(uriFor(dbName));
    await rawClient.connect();
    await rawClient
      .db()
      .collection("promptReactions")
      .insertMany([
        { roomId: "room-y", promptId: "prompt-y", playerId: "player-y", reaction: "👍" },
        { roomId: "room-y", promptId: "prompt-y", playerId: "player-y", reaction: "👍" },
        { roomId: "room-y", promptId: "prompt-y", playerId: "player-y", reaction: "👍" },
      ]);
    await rawClient.close();

    const db = await connectMongo(uriFor(dbName));

    const remaining = await db.collection("promptReactions").find({ roomId: "room-y" }).toArray();
    expect(remaining).toHaveLength(1); // the other 2 duplicates were cleared out, one survivor kept

    const indexNames = (await db.collection("promptReactions").indexes()).map((ix) => ix.name);
    expect(indexNames).toContain("roomId_promptId_playerId_reaction_unique"); // the index still got created

    await disconnectMongo();
  });

  it("is safe to run again on a second connection, without erroring on indexes/collections that already exist", async () => {
    const dbName = "migtest-idempotent";
    await connectMongo(uriFor(dbName));
    await disconnectMongo();

    // A second, independent connection to the same already-migrated
    // database — standing in for a second server instance or process
    // restart — must not throw just because everything's already there.
    const db = await connectMongo(uriFor(dbName));
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining(["rooms", "players", "prompts", "rounds", "turns", "promptReactions", "events"]),
    );
    await disconnectMongo();
  });
});
