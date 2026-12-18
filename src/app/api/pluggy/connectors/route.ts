import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { pluggy } from "@/integrations/pluggy/client";
import { env, isPluggyConfigured } from "@/lib/env";
import { listConnections } from "@/server/accounts";
import { listBankOptions } from "@/server/connectors";

/**
 * Institutions the user can connect, plus which ones are already connected here.
 * Server-side because listing connectors needs the client secret.
 */
export async function GET() {
  if (!isPluggyConfigured()) return NextResponse.json({ error: "Pluggy não configurado (.env)" }, { status: 503 });
  try {
    const banks = await listBankOptions(pluggy(), { includeSandbox: env().PLUGGY_INCLUDE_SANDBOX });
    const connected = listConnections(db()).map((c) => ({ connectorId: c.connectorId, name: c.connectorName }));
    return NextResponse.json({ banks, connected });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Falha ao listar instituições" }, { status: 502 });
  }
}
