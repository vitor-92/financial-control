import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db/client";
import { pluggy } from "@/integrations/pluggy/client";
import { isPluggyConfigured } from "@/lib/env";
import { syncAll } from "@/server/sync/pluggy-sync";

const bodySchema = z.object({ itemId: z.string().uuid() });

/** Called by the widget's onSuccess: imports the new/updated Item right away. */
export async function POST(req: Request) {
  if (!isPluggyConfigured()) return NextResponse.json({ error: "Pluggy não configurado" }, { status: 503 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "itemId inválido" }, { status: 400 });
  const report = await syncAll(db(), pluggy(), { trigger: "connect", itemIds: [parsed.data.itemId] });
  revalidatePath("/", "layout");
  return NextResponse.json(report, { status: report.status === "error" ? 502 : 200 });
}
