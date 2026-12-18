import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { databasePath } from "@/lib/env";
import * as schema from "./schema";
import { seedSystemData } from "./seed-system";

export type DB = BetterSQLite3Database<typeof schema>;

const MIGRATIONS_DIR = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "drizzle");

/**
 * Opens (and migrates) a SQLite database. Local-first: the whole financial
 * history lives in one file under ./data that never leaves the machine.
 *
 * Use `":memory:"` in tests for an isolated, fully-migrated database.
 */
export function openDatabase(file: string = databasePath()): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  seedSystemData(db);
  return db;
}

// Survive Next.js hot reloads in dev without opening a new handle each time.
const globalForDb = globalThis as unknown as { __financeDb?: DB };

export function db(): DB {
  globalForDb.__financeDb ??= openDatabase();
  return globalForDb.__financeDb;
}
