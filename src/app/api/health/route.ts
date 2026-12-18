import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { isPluggyConfigured } from "@/lib/env";

/** Container healthcheck: proves the DB opens and migrations ran. */
export function GET() {
  const row = db().get<{ n: number }>(sql`select count(*) as n from categories`);
  return NextResponse.json({ ok: true, categories: row?.n ?? 0, pluggyConfigured: isPluggyConfigured() });
}
