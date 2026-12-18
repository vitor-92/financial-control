import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db/client";
import { fakePluggy, pluggyAccount, pluggyItem, pluggyTx, testDb } from "@/test/fixtures";
import { createManualAccount, netWorth, updateAccount } from "./accounts";
import { accountBreakdown, dashboard } from "./insights";
import { resolveScope, scopeTree } from "./scope";
import { syncAll } from "./sync/pluggy-sync";
import { countNeedsReview, createManualTransaction, listTransactions } from "./transactions";

/**
 * Two institutions + one manual account, all with activity in May/2026:
 *   Nubank (item-nu): checking  +5.000,00 salary, −45,90 iFood · card −200,00 iFood, owes 200,00
 *   Itaú   (item-it): checking  −120,00 iFood, balance 3.000,00
 *   Manual wallet: −30,00 (balance 100,00)
 */
const MONTH = "2026-05";
const TODAY = "2026-05-31";
let db: DB;
let walletId: string;

beforeEach(async () => {
  db = testDb();
  const nu = pluggyItem({ id: "item-nu", connector: { id: 212, name: "Nubank", imageUrl: "https://x/nu.svg", primaryColor: "820ad1", isSandbox: false } as never });
  const it = pluggyItem({ id: "item-it", connector: { id: 201, name: "Itaú", imageUrl: "https://x/itau.svg", primaryColor: "ec7000", isSandbox: false } as never });
  const client = fakePluggy({
    items: [nu, it],
    accounts: [
      pluggyAccount({ id: "nu-chk", itemId: "item-nu", name: "Conta Nubank", balance: 4954.1 }),
      pluggyAccount({ id: "nu-card", itemId: "item-nu", type: "CREDIT", subtype: "CREDIT_CARD", name: "Cartão Nubank", balance: 200 }),
      pluggyAccount({ id: "it-chk", itemId: "item-it", name: "Conta Corrente", balance: 3000 }),
    ],
    transactions: [
      pluggyTx({ id: "t1", accountId: "nu-chk", type: "CREDIT", amount: 5000, description: "SALARIO ACME", descriptionRaw: "TED SALARIO ACME", categoryId: "01010000" }),
      pluggyTx({ id: "t2", accountId: "nu-chk", amount: -45.9 }),
      pluggyTx({ id: "t3", accountId: "nu-card", amount: -200 }),
      pluggyTx({ id: "t4", accountId: "it-chk", amount: -120 }),
    ],
  });
  await syncAll(db, client, { trigger: "manual" });
  walletId = createManualAccount(db, { name: "Carteira", type: "CASH", balanceCents: 100_00 });
  createManualTransaction(db, { accountId: walletId, date: "2026-05-12", description: "Feira", amountCents: -30_00, categoryId: "mercado" });
});

describe("resolveScope", () => {
  it("'all' means every visible account (no restriction)", () => {
    const s = resolveScope(db, "all");
    expect(s).toMatchObject({ kind: "all", accountIds: null, label: "Todas as contas" });
    expect(s.detail).toContain("4 contas");
  });

  it("an institution scope covers all of its accounts", () => {
    const s = resolveScope(db, "conn:item-nu");
    expect(s).toMatchObject({ kind: "connection", label: "Nubank", imageUrl: "https://x/nu.svg" });
    expect(s.accountIds?.sort()).toEqual(["nu-card", "nu-chk"]);
  });

  it("an account scope is that account, labelled with the institution", () => {
    expect(resolveScope(db, "acc:it-chk")).toMatchObject({ kind: "account", label: "Conta Corrente", detail: "Itaú", accountIds: ["it-chk"] });
  });

  it("uses the user's nickname for the account", () => {
    updateAccount(db, "it-chk", { displayName: "Itaú salário" });
    expect(resolveScope(db, "acc:it-chk").label).toBe("Itaú salário");
  });

  it("manual scope = accounts outside Open Finance", () => {
    expect(resolveScope(db, "manual")).toMatchObject({ kind: "manual", accountIds: [walletId] });
  });

  it("falls back to everything for stale keys (deleted connection, hidden account, garbage)", () => {
    updateAccount(db, "it-chk", { isHidden: true });
    for (const raw of ["conn:item-gone", "acc:it-chk", "acc:nope", "conn:item-it", "lixo", undefined]) {
      expect(resolveScope(db, raw).kind, String(raw)).toBe("all");
    }
  });
});

describe("scopeTree", () => {
  it("groups accounts by institution and keeps manual ones apart", () => {
    const tree = scopeTree(db);
    expect(tree.institutions.map((i) => [i.connection.connectorName, i.accounts.length])).toEqual([
      ["Itaú", 1],
      ["Nubank", 2],
    ]);
    expect(tree.manual.map((a) => a.label)).toEqual(["Carteira"]);
    expect(tree.totalAccounts).toBe(4);
  });
});

describe("scoped numbers", () => {
  it("each scope's expenses add up to the consolidated total", () => {
    const expense = (key: string) => dashboard(db, MONTH, TODAY, resolveScope(db, key)).summary.expenseCents;
    // iFood 45,90 + card 200,00 + iFood 120,00 + feira 30,00
    expect(expense("all")).toBe(395_90);
    expect(expense("conn:item-nu")).toBe(245_90);
    expect(expense("conn:item-it")).toBe(120_00);
    expect(expense("manual")).toBe(30_00);
    expect(expense("conn:item-nu") + expense("conn:item-it") + expense("manual")).toBe(expense("all"));
  });

  it("income stays in the account that received it", () => {
    const income = (key: string) => dashboard(db, MONTH, TODAY, resolveScope(db, key)).summary.incomeCents;
    expect(income("acc:nu-chk")).toBe(5_000_00);
    expect(income("acc:nu-card")).toBe(0);
    expect(income("conn:item-it")).toBe(0);
  });

  it("per-account breakdown rows sum to the consolidated summary", () => {
    const rows = accountBreakdown(db, MONTH);
    const all = dashboard(db, MONTH, TODAY).summary;
    expect(rows).toHaveLength(4);
    expect(rows.reduce((s, r) => s + r.summary.expenseCents, 0)).toBe(all.expenseCents);
    expect(rows.reduce((s, r) => s + r.summary.incomeCents, 0)).toBe(all.incomeCents);
  });

  it("net worth of a scope counts only its accounts (card debt as liability)", () => {
    expect(netWorth(db, resolveScope(db, "conn:item-nu"))).toEqual({ assetsCents: 4_954_10, liabilitiesCents: 200_00, netWorthCents: 4_754_10 });
    expect(netWorth(db).netWorthCents).toBe(4_954_10 - 200_00 + 3_000_00 + 100_00);
  });

  it("plans stay consolidated even when the view is scoped", () => {
    const scoped = dashboard(db, MONTH, TODAY, resolveScope(db, "conn:item-it"));
    const all = dashboard(db, MONTH, TODAY);
    expect(scoped.planning.safe).toEqual(all.planning.safe);
  });
});

describe("transactions under a scope", () => {
  it("lists only the scope's transactions", () => {
    const { rows, total } = listTransactions(db, { month: MONTH, accountIds: resolveScope(db, "conn:item-nu").accountIds });
    expect(total).toBe(3);
    expect(new Set(rows.map((r) => r.institution?.name))).toEqual(new Set(["Nubank"]));
  });

  it("an account filter outside the scope returns nothing instead of leaking other accounts", () => {
    expect(listTransactions(db, { month: MONTH, accountIds: [] }).total).toBe(0);
  });

  it("review queue is counted per scope", () => {
    const total = countNeedsReview(db);
    const parts = ["conn:item-nu", "conn:item-it", "manual"].map((k) => countNeedsReview(db, resolveScope(db, k)));
    expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
    expect(countNeedsReview(db, resolveScope(db, "manual"))).toBe(0); // manual entries are born reviewed
  });
});
