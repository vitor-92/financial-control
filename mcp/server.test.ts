import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createManualAccount } from "@/server/accounts";
import { syncAll } from "@/server/sync/pluggy-sync";
import { fakePluggy, pluggyAccount, pluggyItem, pluggyTx, testDb } from "@/test/fixtures";
import { createFinanceServer } from "./server";

async function connected() {
  const db = testDb();
  const now = new Date();
  await syncAll(
    db,
    fakePluggy({
      items: [pluggyItem()],
      accounts: [pluggyAccount()],
      transactions: [pluggyTx({ date: now }), pluggyTx({ id: "tx-2", description: "TED SALARIO", descriptionRaw: "TED SALARIO ACME", type: "CREDIT", amount: 5000, categoryId: "01010000", date: now })],
    }),
    { trigger: "cli" },
  );
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createFinanceServer(db).connect(serverT);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientT);
  return { client, db };
}

const parse = (r: Awaited<ReturnType<Client["callTool"]>>) => JSON.parse((r.content as Array<{ text: string }>)[0]!.text);

describe("finance MCP server", () => {
  it("exposes annotated read and write tools", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.get_financial_overview?.annotations?.readOnlyHint).toBe(true);
    expect(byName.create_rule?.annotations?.readOnlyHint).toBe(false);
    expect(byName.sync_bank_data?.annotations?.openWorldHint).toBe(true);
  });

  it("returns the same numbers the UI uses", async () => {
    const { client } = await connected();
    const overview = parse(await client.callTool({ name: "get_financial_overview", arguments: {} }));
    expect(overview.income.replace(/\s/g, " ")).toBe("R$ 5.000,00");
    expect(overview.expenses.replace(/\s/g, " ")).toBe("R$ 45,90");
  });

  it("creates a rule from a transaction and recategorizes", async () => {
    const { client } = await connected();
    const r = parse(await client.callTool({ name: "create_rule", arguments: { name: "iFood é lazer", fromTransactionId: "tx-1", setCategoryId: "lazer" } }));
    expect(r).toMatchObject({ pattern: "ifood", direction: "out", transactionsUpdated: 1 });
    const txs = parse(await client.callTool({ name: "query_transactions", arguments: { search: "ifood" } }));
    expect(txs.transactions[0].category).toBe("lazer");
  });

  it("lists institutions with scope keys and analyses one account in isolation", async () => {
    const { client, db } = await connected();
    createManualAccount(db, { name: "Carteira", type: "CASH", balanceCents: 0 });
    const accounts = parse(await client.callTool({ name: "list_accounts", arguments: {} }));
    expect(accounts.institutions).toHaveLength(1);
    expect(accounts.institutions[0]).toMatchObject({ name: "Pluggy Bank", scope: "conn:item-1" });
    expect(accounts.institutions[0].accounts[0].scope).toBe("acc:acc-1");
    expect(accounts.manualAccounts.scope).toBe("manual");

    const manual = parse(await client.callTool({ name: "get_financial_overview", arguments: { scope: "manual" } }));
    expect(manual.scope.label).toBe("Contas manuais");
    expect(manual.expenses.replace(/\s/g, " ")).toBe("R$ 0,00");
    const bank = parse(await client.callTool({ name: "query_transactions", arguments: { scope: "acc:acc-1" } }));
    expect(bank.total).toBe(2);
    expect(bank.transactions[0].institution).toBe("Pluggy Bank");
  });

  it("converts BRL inputs to cents for budgets", async () => {
    const { client } = await connected();
    await client.callTool({ name: "set_budget", arguments: { categoryId: "restaurantes", monthlyLimit: 850.5 } });
    const b = parse(await client.callTool({ name: "get_budgets", arguments: {} }));
    expect(b.budgets[0].available.replace(/\s/g, " ")).toBe("R$ 850,50");
  });

  it("serves the monthly review prompt", async () => {
    const { client } = await connected();
    const p = await client.getPrompt({ name: "revisao-mensal", arguments: { month: "2026-05" } });
    expect(JSON.stringify(p.messages)).toContain("2026-05");
  });
});
