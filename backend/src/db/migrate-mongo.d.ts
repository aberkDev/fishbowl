/**
 * Minimal ambient types for migrate-mongo (it ships none of its own).
 * @types/migrate-mongo exists but pins mongodb ^7.0.0, a major ahead of
 * this backend's ^6.8.0 — declaring just the surface migrate.ts actually
 * uses, against our own installed `mongodb` types, avoids that mismatch.
 */
declare module "migrate-mongo" {
  import type { Db, MongoClient } from "mongodb";

  export interface MigrateMongoConfig {
    mongodb: { url: string; databaseName?: string };
    migrationsDir: string;
    changelogCollectionName: string;
    lockCollectionName: string;
    lockTtl: number;
    migrationFileExtension: string;
    useFileHash: boolean;
    moduleSystem: "commonjs" | "esm";
  }

  export const config: {
    set(config: MigrateMongoConfig): void;
    read(): Promise<MigrateMongoConfig>;
  };

  export function up(db: Db, client: MongoClient): Promise<string[]>;
  export function down(db: Db, client: MongoClient): Promise<string[]>;
  export function status(db: Db): Promise<Array<{ fileName: string; appliedAt: string | Date }>>;
}
