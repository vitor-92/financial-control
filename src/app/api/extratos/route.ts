import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import { MAX_STATEMENT_BYTES } from "@/server/statement-format";
import { exportTransactions, importTransactions } from "@/server/statement-transfer";

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

export function GET(request: Request) {
  const account = new URL(request.url).searchParams.get("conta");
  if (!account) return error("Selecione uma conta.");
  try {
    return new Response(exportTransactions(db(), account), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="lancamentos-orca.csv"',
        "Cache-Control": "no-store",
      },
    });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Falha ao exportar.");
  }
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const expectedOrigin = process.env.FINANCE_DESKTOP_ORIGIN ?? (host ? `${url.protocol}//${host}` : url.origin);
  if (origin !== expectedOrigin || request.headers.get("sec-fetch-site") === "cross-site") {
    return error("Importação disponível apenas na interface local.", 403);
  }
  const account = url.searchParams.get("conta");
  const format = url.searchParams.get("formato");
  if (!account || (format !== "csv" && format !== "ofx")) return error("Selecione uma conta e um arquivo CSV ou OFX.");
  if (request.headers.get("content-type") !== "application/octet-stream") return error("Arquivo inválido.");
  if (!request.body) return error("Arquivo vazio.");
  if (Number(request.headers.get("content-length")) > MAX_STATEMENT_BYTES) return error("Use um arquivo de até 10 MiB.", 413);
  try {
    const segments: Uint8Array[] = [];
    let total = 0;
    const reader = request.body.getReader();
    try {
      while (true) {
        const segment = await reader.read();
        if (segment.done) break;
        total += segment.value.byteLength;
        if (total > MAX_STATEMENT_BYTES) {
          await reader.cancel();
          return error("Use um arquivo de até 10 MiB.", 413);
        }
        segments.push(segment.value);
      }
    } finally {
      reader.releaseLock();
    }
    if (!total) return error("Arquivo vazio.");
    const result = importTransactions(db(), account, format, Buffer.concat(segments, total));
    revalidatePath("/", "layout");
    return Response.json(result);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Falha ao importar.");
  }
}
