import { describe, expect, it } from "vitest";
import { isCardBillPayment, kindForGroup, mapPluggyCategory, slugify, SYSTEM_CATEGORIES, uniqueCategoryId } from "./categories";

describe("mapPluggyCategory", () => {
  it.each([
    ["10000000", -100, "mercado", true],
    ["11020000", -100, "restaurantes", true],
    ["09020000", -100, "assinaturas", true],
    ["05100000", -100, "pagamento-fatura", true],
    ["04020000", -100, "transferencias", true],
    ["01010000", 100, "salario", true],
    ["200300000", -100, "seguros", true], // Pluggy uses 9-digit ids for insurance
    ["17020002", -100, "contas-casa", true],
    ["05070000", -100, "pix-terceiros", false],
    ["05070000", 100, "outras-receitas", false],
  ])("%s (%i) → %s", (id, amount, expected, confident) => {
    expect(mapPluggyCategory(id, amount)).toEqual({ categoryId: expected, confident });
  });

  it("falls back by direction when Pluggy has no category", () => {
    expect(mapPluggyCategory(null, -1).categoryId).toBe("outros");
    expect(mapPluggyCategory(null, 1).categoryId).toBe("outras-receitas");
  });

  it("treats inflows in expense categories as low-confidence refunds", () => {
    expect(mapPluggyCategory("11000000", 2000)).toEqual({ categoryId: "restaurantes", confident: false });
  });

  it("only maps to categories that exist", () => {
    const ids = new Set(SYSTEM_CATEGORIES.map((c) => c.id));
    for (const id of ["01000000", "02010000", "03060000", "06020000", "07040001", "08090000", "12000000", "13000000", "14020000", "15000000", "16000000", "18000000", "19050001", "21000000", "99999999"]) {
      expect(ids.has(mapPluggyCategory(id, -1).categoryId)).toBe(true);
    }
  });
});

describe("custom category helpers", () => {
  it("derives kind from group", () => {
    expect(kindForGroup("renda")).toBe("income");
    expect(kindForGroup("transferencia")).toBe("transfer");
    expect(kindForGroup("essencial")).toBe("expense");
    expect(kindForGroup("estilo")).toBe("expense");
    expect(kindForGroup("financeiro")).toBe("expense");
  });
  it("slugifies pt-BR names", () => {
    expect(slugify("Financiamento do Carro")).toBe("financiamento-do-carro");
    expect(slugify("  Educação & Cursos!! ")).toBe("educacao-cursos");
    expect(slugify("💸")).toBe("");
  });
  it("picks a free id, never colliding with system ids", () => {
    const taken = new Set(SYSTEM_CATEGORIES.map((c) => c.id));
    expect(uniqueCategoryId("Mercado", taken)).toBe("mercado-2");
    expect(uniqueCategoryId("Mercado", new Set([...taken, "mercado-2"]))).toBe("mercado-3");
    expect(uniqueCategoryId("Financiamento", taken)).toBe("financiamento");
    expect(uniqueCategoryId("💸", taken)).toBe("categoria");
  });
});

describe("isCardBillPayment", () => {
  it("recognizes outgoing bill payments only", () => {
    expect(isCardBillPayment("Pagamento de fatura", -100_00)).toBe(true);
    expect(isCardBillPayment("PAGTO FATURA CARTAO", -100_00)).toBe(true);
    expect(isCardBillPayment("Pagamento de fatura", 100_00)).toBe(false);
    expect(isCardBillPayment("Pagamento de faturamento", -1)).toBe(false);
    expect(isCardBillPayment("Pix para Fatura Ltda", -1)).toBe(false);
  });
});
