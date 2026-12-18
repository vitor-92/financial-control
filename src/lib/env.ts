import "dotenv/config";
import path from "node:path";
import { z } from "zod";

/**
 * Single source of truth for configuration. Every module reads env through
 * `env()` — never `process.env` directly — so missing config fails loudly and
 * early with a helpful message instead of deep inside a sync run.
 */
const schema = z.object({
  PLUGGY_CLIENT_ID: z.string().min(1).optional(),
  PLUGGY_CLIENT_SECRET: z.string().min(1).optional(),
  PLUGGY_API_URL: z.string().url().default("https://api.pluggy.ai"),
  /** Show Pluggy sandbox connectors in the widget (useful while developing). */
  PLUGGY_INCLUDE_SANDBOX: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** SQLite file. Relative paths resolve from the project root. */
  DATABASE_PATH: z.string().default("data/finance.db"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export function databasePath(): string {
  const p = env().DATABASE_PATH;
  return path.isAbsolute(p) ? p : path.resolve(/*turbopackIgnore: true*/ process.cwd(), p);
}

export function pluggyCredentials(): { clientId: string; clientSecret: string } {
  const { PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET } = env();
  if (!PLUGGY_CLIENT_ID || !PLUGGY_CLIENT_SECRET) {
    throw new Error(
      "Pluggy credentials missing. Set PLUGGY_CLIENT_ID and PLUGGY_CLIENT_SECRET in .env " +
        "(get them at https://dashboard.pluggy.ai → Applications).",
    );
  }
  return { clientId: PLUGGY_CLIENT_ID, clientSecret: PLUGGY_CLIENT_SECRET };
}

export function isPluggyConfigured(): boolean {
  const { PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET } = env();
  return Boolean(PLUGGY_CLIENT_ID && PLUGGY_CLIENT_SECRET);
}
