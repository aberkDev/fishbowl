// Config for the `migrate-mongo` CLI only (status/up/down/create), run
// from this directory — e.g. `npm run migrate:status`. The app itself
// never reads this file: its own startup (src/db/migrate.ts) builds an
// equivalent config via `config.set()` and reuses the connection
// connectMongo() already has open, instead of connecting a second time.
const config = {
  mongodb: {
    url: process.env.MONGODB_URI ?? "mongodb://localhost:27017/fishbowl",
  },

  migrationsDir: "migrations",
  changelogCollectionName: "changelog",
  lockCollectionName: "changelog_lock",
  lockTtl: 0,
  migrationFileExtension: ".js",
  useFileHash: false,
  moduleSystem: "esm",
};

export default config;
