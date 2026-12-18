import { describe, expect, it } from "vitest";
import { connectionBrand, institutionFromAccountNames, isAggregatorConnector } from "./institutions";

describe("institutionFromAccountNames", () => {
  it("recognizes the real bank behind legal account names", () => {
    expect(institutionFromAccountNames(["Nu Pagamentos S.A. - Instituição de Pagamento"])).toEqual({ name: "Nubank", color: "#820ad1" });
    expect(institutionFromAccountNames(["Banco Inter S.A."])?.name).toBe("Inter");
    expect(institutionFromAccountNames(["BANCO C6 S.A."])?.name).toBe("C6 Bank");
    expect(institutionFromAccountNames(["Itaú Unibanco S.A."])?.name).toBe("Itaú");
  });

  it("uses the first account that matches a known brand", () => {
    expect(institutionFromAccountNames(["Conta Corrente", "Cartão Nubank Mastercard"])?.name).toBe("Nubank");
  });

  it("falls back to a cleaned legal name for unknown institutions", () => {
    expect(institutionFromAccountNames(["Cooperativa Exemplo Ltda - Conta Pagamento"])).toEqual({ name: "Cooperativa Exemplo", color: null });
    expect(institutionFromAccountNames(["Banco Fictício S.A. (Conta Corrente)"])).toEqual({ name: "Banco Fictício", color: null });
  });

  it("returns null when there is nothing to go on", () => {
    expect(institutionFromAccountNames([])).toBeNull();
    expect(institutionFromAccountNames(["  "])).toBeNull();
  });

  it("does not confuse words that merely contain a brand", () => {
    expect(institutionFromAccountNames(["Internacional Banco S.A."])?.name).toBe("Internacional Banco");
  });
});

describe("connectionBrand", () => {
  const meu = { connectorName: "MeuPluggy", connectorImageUrl: "https://cdn/meu.svg", primaryColor: "#ef294b" };

  it("shows the underlying bank (with brand color, no aggregator logo) for aggregator items", () => {
    expect(connectionBrand({ ...meu, displayName: "Nubank" })).toEqual({ label: "Nubank", imageUrl: null, color: "#820ad1", via: "MeuPluggy" });
  });

  it("keeps the aggregator identity until a name is known", () => {
    expect(connectionBrand({ ...meu, displayName: null })).toMatchObject({ label: "MeuPluggy", imageUrl: "https://cdn/meu.svg" });
  });

  it("a direct connector keeps its own logo; a user nickname replaces only the label", () => {
    const direct = { connectorName: "Itaú", connectorImageUrl: "https://cdn/itau.svg", primaryColor: "#ec7000" };
    expect(connectionBrand(direct)).toEqual({ label: "Itaú", imageUrl: "https://cdn/itau.svg", color: "#ec7000", via: null });
    expect(connectionBrand({ ...direct, displayName: "Itaú PJ" }).label).toBe("Itaú PJ");
  });

  it("detects aggregators by name, not id", () => {
    expect(isAggregatorConnector("MeuPluggy")).toBe(true);
    expect(isAggregatorConnector("Meu Pluggy")).toBe(true);
    expect(isAggregatorConnector("Pluggy Bank")).toBe(false);
  });
});
