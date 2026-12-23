import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("origem para importar extratos", () => {
  it("aceita o endereço do desktop mesmo quando o Next normaliza a URL interna", async () => {
    vi.stubEnv("FINANCE_DESKTOP_ORIGIN", "http://127.0.0.1:51234");
    const response = await POST(new Request("http://localhost:51234/api/extratos", {
      method: "POST",
      headers: { Origin: "http://127.0.0.1:51234" },
    }));
    expect(response.status).toBe(400);
  });

  it("recusa uma origem de outro endereço", async () => {
    vi.stubEnv("FINANCE_DESKTOP_ORIGIN", "http://127.0.0.1:51234");
    const response = await POST(new Request("http://localhost:51234/api/extratos", {
      method: "POST",
      headers: { Origin: "http://localhost:51234" },
    }));
    expect(response.status).toBe(403);
  });
});
