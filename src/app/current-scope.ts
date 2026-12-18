import { cookies } from "next/headers";
import { db } from "@/db/client";
import { resolveScope, type AccountScope } from "@/server/scope";
import { SCOPE_COOKIE } from "./scope-cookie";

/** The account scope for this request (cookie → resolved against current accounts; stale keys fall back to "all"). */
export async function currentScope(): Promise<AccountScope> {
  const jar = await cookies();
  return resolveScope(db(), jar.get(SCOPE_COOKIE)?.value);
}
