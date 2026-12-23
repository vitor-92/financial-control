import { NextResponse, type NextRequest } from "next/server";
import { remotePolicy } from "@/lib/remote-policy";

export function proxy(request: NextRequest) {
  const origin = process.env.FINANCE_DESKTOP_ORIGIN;
  if (origin && (
    request.headers.get("host") !== new URL(origin).host ||
    request.headers.get("sec-fetch-site") === "cross-site" ||
    (request.headers.has("origin") && request.headers.get("origin") !== origin)
  )) {
    return new NextResponse("Acesso permitido pela janela local.", { status: 403 });
  }
  const { pluggy } = remotePolicy();
  if (!pluggy && request.nextUrl.pathname.startsWith("/api/pluggy/")) {
    return new NextResponse("Open Finance indisponível no perfil offline.", { status: 403 });
  }

  const response = NextResponse.next();
  if (!pluggy) response.headers.set("Content-Security-Policy", "connect-src 'self'; img-src 'self' data: blob:; frame-src 'none'; frame-ancestors 'none'; form-action 'self'");
  return response;
}
