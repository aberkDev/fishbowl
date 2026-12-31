import path from "node:path";
import type { Db, MongoClient } from "mongodb";

/**
 * Applies any pending migrations (see ../../migrations) via
 * migrate-mongo's programmatic API, reusing the connection connectMongo
 * already has open rather than letting migrate-mongo open a second one
 * of its own. `migrationsDir` is resolved from the process's cwd, which
 * is always this package's own root — `backend/` in dev and test (npm
 * scripts run from wherever package.json lives) and `/app` in the
 * production image (the Dockerfile's WORKDIR, which also copies
 * `migrations/` there as a sibling of `dist/`).
 *
 * A migration failure is logged, not thrown: an app that's slightly out
 * of schema (a missing index, say) still mostly works, and refusing to
 * start at all over that would be worse for this single-environment
 * app than running once without it. A lock conflict (another instance
 * already mid-migration — e.g. two Cloud Run revisions starting at
 * once) looks exactly like any other failure here and is just as
 * harmless to skip: the loser's connection proceeds unmigrated, but the
 * winner's migration still lands, and the very next connection after
 * that (another request, another instance) sees it applied.
 */
export async function runMigrations(db: Db, client: MongoClient): Promise<void> {
  try {
    const { config, up } = await import("migrate-mongo");
    config.set({
      mongodb: { url: "unused — the db/client above are reused directly, see up(db, client) below" },
      migrationsDir: path.join(process.cwd(), "migrations"),
      changelogCollectionName: "changelog",
      lockCollectionName: "changelog_lock",
      lockTtl: 0,
      migrationFileExtension: ".js",
      useFileHash: false,
      moduleSystem: "esm",
    });

    const migrated = await up(db, client);
    if (migrated.length > 0) {
      console.log(`migrate-mongo: applied ${migrated.join(", ")}`);
    }
  } catch (err) {
    console.error("migrate-mongo: failed to apply pending migrations", err);
  }
}
