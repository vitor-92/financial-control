import { sql } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { SYSTEM_CATEGORIES } from "@/core/categories";
import * as schema from "./schema";

/**
 * Idempotent: upserts the system category taxonomy on every boot so new
 * categories shipped in code appear automatically, while user edits to
 * name/color/icon/group of system categories are preserved (golden rule 3).
 * `kind` is still enforced: cash-flow semantics depend on it and the UI never edits it.
 */
export function seedSystemData(db: BetterSQLite3Database<typeof schema>): void {
  db.transaction((tx) => {
    SYSTEM_CATEGORIES.forEach((c, i) => {
      tx.insert(schema.categories)
        .values({ ...c, sortOrder: i, isSystem: true })
        .onConflictDoUpdate({
          target: schema.categories.id,
          set: { kind: c.kind, sortOrder: sql`excluded.sort_order` },
        })
        .run();
    });
  });
}
