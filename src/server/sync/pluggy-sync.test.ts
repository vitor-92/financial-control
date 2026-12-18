import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { accounts, connections, transactions } from "@/db/schema";
import { fakePluggy, pluggyAccount, pluggyItem, pluggyTx, testDb } from "@/test/fixtures";
import { createRule } from "../rules";
import { updateTransaction } from "../transactions";
import { syncAll } from "./pluggy-sync";

describe("syncAll", () => {
  it("imports connections, accounts and categorized transactions", async () => {
    const db = testDb();
    const client = fakePluggy({
      items: [pluggyItem()],
      accounts: [pluggyAccount()],
      transactions: [
        pluggyTx(),
        pluggyTx({ id: "tx-2", description: "TED SALARIO", type: "CREDIT", amount: 8000, categoryId: "01010000" }),
        pluggyTx({ id: "tx-3", description: "PIX JOAO", amount: -50, categoryId: "05070000" }),
      ],
    });
    const report = await syncAll(db, client, { trigger: "cli" });

    expect(report).toMatchObject({ status: "success", connectionsSynced: 1, accountsSynced: 1, transactionsCreated: 3 });
    expect(db.select().from(connections).all()).toHaveLength(1);
    expect(db.select().from(accounts).get()?.balanceCents).toBe(152035);
    const rows = Object.fromEntries(db.select().from(transactions).all().map((t) => [t.id, t]));
    expect(rows["tx-1"]).toMatchObject({ categoryId: "restaurantes", categorySource: "pluggy", needsReview: false });
    expect(rows["tx-2"]).toMatchObject({ categoryId: "salario", amountCents: 800000 });
    expect(rows["tx-3"]).toMatchObject({ categoryId: "pix-terceiros", needsReview: true });
  });

  it("is idempotent and never overwrites user decisions", async () => {
    const db = testDb();
    const state = { items: [pluggyItem()], accounts: [pluggyAccount()], transactions: [pluggyTx()] };
    await syncAll(db, fakePluggy(state), { trigger: "cli" });
    updateTransaction(db, "tx-1", { categoryId: "lazer", notes: "aniversário" });

    state.transactions = [pluggyTx({ amount: -47.9 })]; // provider corrected the amount
    const second = await syncAll(db, fakePluggy(state), { trigger: "cli" });

    expect(second.transactionsCreated).toBe(0);
    expect(second.transactionsUpdated).toBe(1);
    const tx = db.select().from(transactions).where(eq(transactions.id, "tx-1")).get();
    expect(tx).toMatchObject({ amountCents: -4790, categoryId: "lazer", categorySource: "user", notes: "aniversário" });
  });

  it("removes pending transactions that were re-issued as posted", async () => {
    const db = testDb();
    const state = {
      items: [pluggyItem()],
      accounts: [pluggyAccount()],
      transactions: [pluggyTx({ id: "pending-1", status: "PENDING" as never })],
    };
    await syncAll(db, fakePluggy(state), { trigger: "cli" });
    state.transactions = [pluggyTx({ id: "posted-1" })];
    const r = await syncAll(db, fakePluggy(state), { trigger: "cli" });
    expect(r.transactionsRemoved).toBe(1);
    expect(db.select().from(transactions).all().map((t) => t.id)).toEqual(["posted-1"]);
  });

  it("applies user rules before Pluggy categories", async () => {
    const db = testDb();
    createRule(db, { name: "iFood é lazer", pattern: "ifood", setCategoryId: "lazer", setDescription: "iFood" });
    await syncAll(db, fakePluggy({ items: [pluggyItem()], accounts: [pluggyAccount()], transactions: [pluggyTx()] }), { trigger: "cli" });
    expect(db.select().from(transactions).get()).toMatchObject({ categoryId: "lazer", categorySource: "rule", description: "iFood" });
  });

  it("reports broken connections as partial without failing", async () => {
    const db = testDb();
    const r = await syncAll(db, fakePluggy({ items: [pluggyItem({ status: "LOGIN_ERROR" })], accounts: [], transactions: [] }), { trigger: "cli" });
    expect(r.status).toBe("partial");
    expect(r.log.join()).toMatch(/LOGIN_ERROR/);
  });
  it("keeps syncing known connections when Pluggy cannot list items (Meu Pluggy accounts)", async () => {
    const db = testDb();
    const state = { items: [pluggyItem({ id: "item-meu" })], accounts: [pluggyAccount({ itemId: "item-meu" })], transactions: [pluggyTx()] };
    // First import comes from the widget's onSuccess (explicit item id).
    await syncAll(db, fakePluggy(state), { trigger: "connect", itemIds: ["item-meu"] });
    state.transactions.push(pluggyTx({ id: "tx-new", amount: -10 }));

    const noListing = { ...fakePluggy(state), fetchAllItems: async () => { throw new Error("403 forbidden"); } } as unknown as ReturnType<typeof fakePluggy>;
    const report = await syncAll(db, noListing, { trigger: "manual" });

    expect(report).toMatchObject({ status: "success", connectionsSynced: 1, transactionsCreated: 1 });
    expect(report.log.join(" ")).toContain("já conhecidas");
  });

  it("one unreachable connection does not stop the others", async () => {
    const db = testDb();
    const state = {
      items: [pluggyItem({ id: "item-a" }), pluggyItem({ id: "item-b" })],
      accounts: [pluggyAccount({ id: "a1", itemId: "item-a" }), pluggyAccount({ id: "b1", itemId: "item-b" })],
      transactions: [pluggyTx({ id: "ta", accountId: "a1" }), pluggyTx({ id: "tb", accountId: "b1" })],
    };
    await syncAll(db, fakePluggy(state), { trigger: "cli" });
    state.items = [state.items[1]!]; // item-a deleted on Pluggy's side, still known locally
    const flaky = { ...fakePluggy(state), fetchItem: async (id: string) => { const it = state.items.find((i) => i.id === id); if (!it) throw new Error("404 item not found"); return it; } } as unknown as ReturnType<typeof fakePluggy>;

    const report = await syncAll(db, flaky, { trigger: "manual" });
    expect(report.status).toBe("partial");
    expect(report.connectionsSynced).toBe(1);
    expect(report.log.join(" ")).toContain("404");
  });
  it("names each MeuPluggy connection after its real bank, without overriding the user's name", async () => {
    const db = testDb();
    const meu = { id: 200, name: "MeuPluggy", imageUrl: "https://x/meu.svg", primaryColor: "ef294b", isSandbox: false } as never;
    const state = {
      items: [pluggyItem({ id: "meu-nu", connector: meu }), pluggyItem({ id: "meu-inter", connector: meu })],
      accounts: [
        pluggyAccount({ id: "nu", itemId: "meu-nu", name: "Nu Pagamentos S.A. - Instituição de Pagamento" }),
        pluggyAccount({ id: "in", itemId: "meu-inter", name: "Banco Inter S.A." }),
      ],
      transactions: [],
    };
    await syncAll(db, fakePluggy(state), { trigger: "connect", itemIds: ["meu-nu", "meu-inter"] });
    const names = () => Object.fromEntries(db.select().from(connections).all().map((c) => [c.id, c.displayName]));
    expect(names()).toEqual({ "meu-nu": "Nubank", "meu-inter": "Inter" });

    db.update(connections).set({ displayName: "Inter PJ" }).where(eq(connections.id, "meu-inter")).run();
    await syncAll(db, fakePluggy(state), { trigger: "manual", itemIds: ["meu-nu", "meu-inter"] });
    expect(names()["meu-inter"]).toBe("Inter PJ");
  });

  it("leaves direct connectors unnamed (their connector name is already the bank)", async () => {
    const db = testDb();
    await syncAll(db, fakePluggy({ items: [pluggyItem()], accounts: [pluggyAccount()], transactions: [] }), { trigger: "cli" });
    expect(db.select().from(connections).get()?.displayName).toBeNull();
  });
});
