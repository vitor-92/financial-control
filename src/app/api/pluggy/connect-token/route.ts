import { NextResponse } from "next/server";
import { isPluggyConfigured } from "@/lib/env";
import { pluggy } from "@/integrations/pluggy/client";

/**
 * Issues a short-lived (30 min) Connect Token for the Pluggy widget.
 * The client secret never reaches the browser — only this token does.
 * Body: { itemId?: string } to open the widget in update/reconnect mode.
 */
export async function POST(req: Request) {
  if (!isPluggyConfigured()) {
    return NextResponse.json({ error: "Pluggy não configurado (.env)" }, { status: 503 });
  }
  const body = (await req.json().catch(() => ({}))) as { itemId?: unknown };
  const itemId = typeof body.itemId === "string" ? body.itemId : undefined;
  try {
    const { accessToken } = await pluggy().createConnectToken(itemId, { clientUserId: "local-user", avoidDuplicates: true });
    return NextResponse.json({ accessToken });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Falha ao gerar token" }, { status: 502 });
  }
}
