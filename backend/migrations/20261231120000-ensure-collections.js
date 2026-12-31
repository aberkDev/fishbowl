// Creates every collection this app writes to, if it doesn't already
// exist. MongoDB would auto-create each of these on its own first
// insert anyway — this migration exists so a brand-new database shows
// the whole schema up front (useful for anyone poking around in Atlas
// or compass before a single room's ever been played), and so the next
// migration (indexes) always has a real collection to attach to.
//
// See backend/src/db/mongo.ts's `collections` for where each of these
// is read/written from in application code.
const COLLECTIONS = ["rooms", "players", "prompts", "rounds", "turns", "promptReactions", "events"];

export default {
  async up(db) {
    const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
    for (const name of COLLECTIONS) {
      if (!existing.has(name)) {
        await db.createCollection(name);
      }
    }
  },

  async down() {
    // Deliberately a no-op: dropping a collection here would destroy
    // real game data on a rollback. If a collection genuinely needs to
    // go away, that's a conscious, separate, hand-run operation — never
    // something this migration framework does automatically.
  },
};
