import { describe, expect, it } from "vitest";
import { pluggyAccount, pluggyItem, pluggyTx } from "@/test/fixtures";
import { mapAccount, mapItem, mapTransaction, signedAmountCents } from "./mapper";

describe("signedAmountCents", () => {
  it("derives the sign from type, not from amount (credit cards report purchases as positive)", () => {
    expect(signedAmountCents({ amount: 45.9, type: "DEBIT" })).toBe(-4590);
    expect(signedAmountCents({ amount: -45.9, type: "DEBIT" })).toBe(-4590);
    expect(signedAmountCents({ amount: 100, type: "CREDIT" })).toBe(10000);
  });
});

describe("mapTransaction", () => {
  it("maps core fields and prettifies descriptions", () => {
    const m = mapTransaction(pluggyTx());
    expect(m).toMatchObject({ id: "tx-1", date: "2026-05-10", amountCents: -4590, description: "Pag Ifood", pluggyCategoryId: "11020000", status: "POSTED" });
  });
  it("uses the card purchase date and installment data", () => {
    const m = mapTransaction(
      pluggyTx({ creditCardMetadata: { purchaseDate: new Date("2026-04-28T00:00:00Z"), installmentNumber: 2, totalInstallments: 10 } as never }),
    );
    expect(m.date).toBe("2026-04-28");
    expect(m).toMatchObject({ installmentNumber: 2, totalInstallments: 10 });
  });
  it("prefers the merchant name when Pluggy enriched it", () => {
    const m = mapTransaction(pluggyTx({ merchant: { name: "IFOOD", businessName: "IFOOD.COM AGENCIA", cnpj: "1" } }));
    expect(m.merchantName).toBe("Ifood");
  });
});

describe("mapAccount / mapItem", () => {
  it("captures credit limit for cards", () => {
    const a = mapAccount(pluggyAccount({ type: "CREDIT", subtype: "CREDIT_CARD", balance: 812.5, creditData: { creditLimit: 5000 } as never }));
    expect(a).toMatchObject({ type: "CREDIT", balanceCents: 81250, creditLimitCents: 500000 });
  });
  it("normalizes connector color", () => {
    expect(mapItem(pluggyItem()).primaryColor).toBe("#ef294b");
  });
});
