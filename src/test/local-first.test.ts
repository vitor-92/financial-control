import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { remotePolicy } from "@/lib/remote-policy";
import { proxy } from "@/proxy";

afterEach(() => vi.unstubAllEnvs());

describe("política local", () => {
  it("exige autorização por provedor e mantém o desktop local", () => {
    expect(remotePolicy({})).toEqual({ pluggy: false, anthropic: false });
    expect(remotePolicy({ PLUGGY_CLIENT_SECRET: "fictício" })).toEqual({ pluggy: true, anthropic: false });
    expect(remotePolicy({ PLUGGY_CLIENT_SECRET: "fictício", FINANCE_ENABLE_PLUGGY: "false" })).toEqual({ pluggy: false, anthropic: false });
    expect(remotePolicy({ FINANCE_ENABLE_PLUGGY: "true" })).toEqual({ pluggy: true, anthropic: false });
    expect(remotePolicy({ FINANCE_ENABLE_ANTHROPIC: "true" })).toEqual({ pluggy: false, anthropic: true });
    expect(remotePolicy({ FINANCE_DESKTOP: "1", FINANCE_ENABLE_PLUGGY: "true", FINANCE_ENABLE_ANTHROPIC: "true" })).toEqual({ pluggy: false, anthropic: false });
  });

  it("protege a interface local e bloqueia Open Finance por padrão", () => {
    vi.stubEnv("FINANCE_ENABLE_PLUGGY", "false");
    vi.stubEnv("FINANCE_DESKTOP", undefined);
    vi.stubEnv("FINANCE_DESKTOP_ORIGIN", undefined);
    expect(proxy(new NextRequest("http://localhost/api/pluggy/connectors")).status).toBe(403);
    expect(proxy(new NextRequest("http://localhost/transacoes")).headers.get("Content-Security-Policy")).toContain("connect-src 'self'");

    vi.stubEnv("FINANCE_ENABLE_PLUGGY", "true");
    expect(proxy(new NextRequest("http://localhost/api/pluggy/connectors")).status).toBe(200);

    vi.stubEnv("FINANCE_DESKTOP_ORIGIN", "http://127.0.0.1:12345");
    const options = { headers: { host: "127.0.0.1:12345" } };
    expect(proxy(new NextRequest("http://127.0.0.1:12345/api/pluggy/connectors", options)).status).toBe(403);
    expect(proxy(new NextRequest("http://127.0.0.1:12345/", { headers: { ...options.headers, origin: "https://example.invalid" } })).status).toBe(403);
  });
});
