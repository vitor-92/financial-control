import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { isPluggyConfigured } from "@/lib/env";

/** Container healthcheck: proves the DB opens and migrations ran. */
export function GET(request: Request) {
  const row = db().get<{ n: number }>(sql`select count(*) as n from categories`);
  const response = NextResponse.json({ ok: true, categories: row?.n ?? 0, pluggyConfigured: isPluggyConfigured() });
  const nonce = process.env.FINANCE_DESKTOP_READY;
  if (nonce && request.headers.get("x-finance-health") === "1") {
    response.headers.set("x-finance-ready", nonce);
  }
  return response;
}
