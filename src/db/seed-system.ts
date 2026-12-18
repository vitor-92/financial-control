import { sql } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { SYSTEM_CATEGORIES } from "@/core/categories";
import * as schema from "./schema";

/**
 * Idempotent: upserts the system category taxonomy on every boot so new
 * categories shipped in code appear automatically, while user edits to
 * name/color/icon of system categories are preserved.
 */
export function seedSystemData(db: BetterSQLite3Database<typeof schema>): void {
  db.transaction((tx) => {
    SYSTEM_CATEGORIES.forEach((c, i) => {
      tx.insert(schema.categories)
        .values({ ...c, sortOrder: i, isSystem: true })
        .onConflictDoUpdate({
          target: schema.categories.id,
          set: { kind: c.kind, group: c.group, sortOrder: sql`excluded.sort_order` },
        })
        .run();
    });
  });
}
