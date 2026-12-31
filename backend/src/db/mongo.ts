/**
 * MongoDB connection + collection accessors.
 *
 * Data model (FOUNDATION-PLAN.md section 5): Room/Player/Round/Turn as
 * mutable documents (Team ended up as just a `teamId` field on Player,
 * not its own collection); `events` is the append-only projection
 * source and is never mutated or deleted from, only appended to.
 *
 * Every real connection runs any pending migrations (see ../../migrations
 * and ./migrate.ts) before this function returns — new collections and
 * indexes land automatically, in dev, in tests, and in production alike.
 */
import { MongoClient, type Db } from "mongodb";
import { runMigrations } from "./migrate.js";

let client: MongoClient | undefined;
let db: Db | undefined;

export async function connectMongo(uri = process.env.MONGODB_URI ?? "mongodb://localhost:27017/fishbowl"): Promise<Db> {
  if (db) return db;
  client = new MongoClient(uri);
  await client.connect();
  db = client.db();
  await runMigrations(db, client);
  return db;
}

export async function disconnectMongo(): Promise<void> {
  await client?.close();
  client = undefined;
  db = undefined;
}

export function getDb(): Db {
  if (!db) throw new Error("Mongo not connected — call connectMongo() first");
  return db;
}

export const collections = {
  rooms: () => getDb().collection("rooms"),
  players: () => getDb().collection("players"),
  prompts: () => getDb().collection("prompts"),
  rounds: () => getDb().collection("rounds"),
  turns: () => getDb().collection("turns"),
  /** One doc per (roomId, promptId, playerId, reaction) a player currently has active — existence alone is the fact; see recordPromptReaction. */
  promptReactions: () => getDb().collection("promptReactions"),
  /** Append-only. Never update()/deleteOne() against this collection. */
  events: () => getDb().collection("events"),
};
