import { eq } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_SPLIT } from "@/core/planner";
import type { DB } from "@/db/client";
import { settings } from "@/db/schema";
import { nowIso } from "./ids";

/** Typed settings registry: every key has a schema and a default. */
const REGISTRY = {
  /** Expected monthly net income; 0 = infer from history. */
  expectedMonthlyIncomeCents: z.number().int().min(0).default(0),
  splitTarget: z
    .object({ essencial: z.number(), estilo: z.number(), financeiro: z.number() })
    .default(DEFAULT_SPLIT),
  /** Days of overlap re-fetched on each sync to catch pending → posted changes. */
  syncOverlapDays: z.number().int().min(0).max(60).default(10),
  /** How far back the very first sync of an account goes. */
  initialSyncMonths: z.number().int().min(1).max(24).default(12),
} as const;

type Registry = typeof REGISTRY;
export type SettingKey = keyof Registry;
export type SettingValue<K extends SettingKey> = z.infer<Registry[K]>;

export function getSetting<K extends SettingKey>(db: DB, key: K): SettingValue<K> {
  const row = db.select().from(settings).where(eq(settings.key, key)).get();
  const schema = REGISTRY[key];
  if (!row) return schema.parse(undefined) as SettingValue<K>;
  const parsed = schema.safeParse(JSON.parse(row.value));
  return (parsed.success ? parsed.data : schema.parse(undefined)) as SettingValue<K>;
}

export function setSetting<K extends SettingKey>(db: DB, key: K, value: SettingValue<K>): void {
  const valid = REGISTRY[key].parse(value);
  db.insert(settings)
    .values({ key, value: JSON.stringify(valid), updatedAt: nowIso() })
    .onConflictDoUpdate({ target: settings.key, set: { value: JSON.stringify(valid), updatedAt: nowIso() } })
    .run();
}
