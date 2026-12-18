import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { ModelCommand } from "@/core/categorization-command";
import type { DB } from "@/db/client";
import { categories, transactions } from "@/db/schema";
import type { CommandInterpreter } from "@/integrations/anthropic/categorization-interpreter";
import { fakePluggy, pluggyAccount, pluggyItem, pluggyTx, testDb } from "@/test/fixtures";
import { createManualAccount } from "./accounts";
import { applyCommand, interpretCategorization } from "./categorization-assistant";
import { createCategory, deleteCategory, updateCategory } from "./categories";
import { syncAll } from "./sync/pluggy-sync";
import { createManualTransaction, updateTransaction } from "./transactions";

const base: ModelCommand = {
  understood: true,
  reason: null,
  summary: "Saídas de R$ 2.600,00 → Empréstimos e financiamentos",
  text: null,
  matchType: "contains",
  direction: "out",
  minAmount: 2600,
  maxAmount: 2600,
  currentCategoryId: null,
  targetCategoryId: "dividas",
  newCategoryName: null,
  newCategoryGroup: null,
  applyToFuture: true,
};

/** Records what the "LLM" received, so the privacy contract is testable. */
function fakeInterpreter(out: Partial<ModelCommand> = {}) {
  const calls: { instruction: string; catalog: unknown }[] = [];
  const interpreter: CommandInterpreter = {
    async interpret(instruction, catalog) {
      calls.push({ instruction, catalog });
      return { ...base, ...out };
    },
  };
  return { interpreter, calls };
}

const categoryOf = (db: DB, id: string) => db.select().from(transactions).where(eq(transactions.id, id)).get();

let db: DB;
let wallet: string;

beforeEach(async () => {
  db = testDb();
  await syncAll(
    db,
    fakePluggy({
      items: [pluggyItem()],
      accounts: [pluggyAccount()],
      transactions: [
        pluggyTx({ id: "fin-1", date: new Date("2026-04-10T12:00:00Z"), description: "Pix enviado|Banco Fin", amount: -2600, categoryId: "05000000" }),
        pluggyTx({ id: "fin-2", date: new Date("2026-05-10T12:00:00Z"), description: "Pix enviado|Banco Fin", amount: -2600, categoryId: "05000000" }),
        pluggyTx({ id: "other", date: new Date("2026-05-11T12:00:00Z"), description: "Pix enviado|Fulano", amount: -2599.99, categoryId: "05000000" }),
        pluggyTx({ id: "income", date: new Date("2026-05-12T12:00:00Z"), type: "CREDIT", description: "Recebido", amount: 2600, categoryId: "01040000" }),
      ],
    }),
    { trigger: "manual" },
  );
  wallet = createManualAccount(db, { name: "Carteira", type: "CASH", balanceCents: 0 });
});

describe("interpretCategorization", () => {
  it("previews only exact R$ 2.600 debits and sends no transaction data to the model", async () => {
    const { interpreter, calls } = fakeInterpreter();
    const r = await interpretCategorization(db, "todas as contas de 2600 reais são financiamento", interpreter);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.preview).toMatchObject({ total: 2, volumeCents: 5_200_00, targetName: "Empréstimos e financiamentos", targetIsNew: false });
    expect(r.plan.preview.sample.map((s) => s.id).sort()).toEqual(["fin-1", "fin-2"]);

    const sent = JSON.stringify(calls[0]);
    expect(sent).not.toContain("Banco Fin");
    expect(sent).not.toContain("Fulano");
    expect(sent).toContain("dividas"); // catalog only
  });

  it("surfaces the model's reason when it can't interpret", async () => {
    const { interpreter } = fakeInterpreter({ understood: false, reason: "Qual valor?" });
    expect(await interpretCategorization(db, "muda aquelas lá", interpreter)).toEqual({ ok: false, error: "Qual valor?" });
  });

  it("rejects too-short instructions without calling the model", async () => {
    const { interpreter, calls } = fakeInterpreter();
    expect((await interpretCategorization(db, "oi", interpreter)).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("applyCommand", () => {
  it("moves the matches as the user's choice and catches future syncs with a rule", async () => {
    const { interpreter } = fakeInterpreter();
    const r = await interpretCategorization(db, "todas as contas de 2600 reais são financiamento", interpreter);
    if (!r.ok) throw new Error(r.error);
    expect(applyCommand(db, r.plan.command)).toEqual({ changed: 2, categoryName: "Empréstimos e financiamentos", ruleCreated: true });
    expect(categoryOf(db, "fin-1")).toMatchObject({ categoryId: "dividas", categorySource: "user", needsReview: false });
    expect(categoryOf(db, "other")?.categoryId).toBe("pix-terceiros");
    expect(categoryOf(db, "income")?.categoryId).not.toBe("dividas");

    // Next month's installment arrives through sync → the rule categorizes it.
    await syncAll(
      db,
      fakePluggy({
        items: [pluggyItem()],
        accounts: [pluggyAccount()],
        transactions: [pluggyTx({ id: "fin-3", date: new Date("2026-06-10T12:00:00Z"), description: "Pix enviado|Banco Fin", amount: -2600, categoryId: "05000000" })],
      }),
      { trigger: "manual" },
    );
    expect(categoryOf(db, "fin-3")).toMatchObject({ categoryId: "dividas", categorySource: "rule" });
  });

  it("also overrides earlier manual picks (newer explicit instruction) and reports them", async () => {
    updateTransaction(db, "fin-1", { categoryId: "lazer" });
    const { interpreter } = fakeInterpreter();
    const r = await interpretCategorization(db, "todas as contas de 2600 reais são financiamento", interpreter);
    if (!r.ok) throw new Error(r.error);
    expect(r.plan.preview.manuallyCategorized).toBe(1);
    applyCommand(db, r.plan.command);
    expect(categoryOf(db, "fin-1")?.categoryId).toBe("dividas");
  });

  it("creates a new category when the instruction names one", async () => {
    createManualTransaction(db, { accountId: wallet, date: "2026-05-20", description: "Mensalidade judô", amountCents: -180_00, categoryId: "outros" });
    const { interpreter } = fakeInterpreter({ text: "judô", minAmount: null, maxAmount: null, targetCategoryId: null, newCategoryName: "Esportes", newCategoryGroup: "estilo" });
    const r = await interpretCategorization(db, "mensalidade de judô vai para uma categoria nova Esportes", interpreter);
    if (!r.ok) throw new Error(r.error);
    expect(r.plan.preview).toMatchObject({ total: 1, targetIsNew: true, targetName: "Esportes" });
    applyCommand(db, r.plan.command);
    const created = db.select().from(categories).where(eq(categories.id, "esportes")).get();
    expect(created).toMatchObject({ name: "Esportes", kind: "expense", group: "estilo", isSystem: false });
  });

  it("re-validates the command coming back from the browser", () => {
    expect(() => applyCommand(db, { filter: {}, target: {}, applyToFuture: true, summary: "" })).toThrow();
    expect(() =>
      applyCommand(db, {
        filter: { text: null, matchType: "contains", direction: "any", minAmountCents: null, maxAmountCents: null, currentCategoryId: null },
        target: { categoryId: "dividas" },
        applyToFuture: false,
        summary: "tudo",
      }),
    ).toThrow(/Filtro vazio/);
  });
});

describe("categories", () => {
  it("creates with kind from group and reuses an existing name", () => {
    expect(createCategory(db, { name: "Freela", group: "renda" })).toEqual({ id: "freela", created: true });
    expect(db.select().from(categories).where(eq(categories.id, "freela")).get()?.kind).toBe("income");
    expect(createCategory(db, { name: "freela", group: "renda" })).toEqual({ id: "freela", created: false });
  });

  it("lets system categories move between groups of the same kind only", () => {
    updateCategory(db, "pix-terceiros", { group: "essencial", name: "Pix (contas)" });
    expect(db.select().from(categories).where(eq(categories.id, "pix-terceiros")).get()).toMatchObject({ group: "essencial", kind: "expense", name: "Pix (contas)" });
    expect(() => updateCategory(db, "pix-terceiros", { group: "renda" })).toThrow(/mesmo tipo/);
  });

  it("deletes only user categories, sending their transactions back to review", () => {
    expect(() => deleteCategory(db, "mercado")).toThrow();
    const { id } = createCategory(db, { name: "Hobby", group: "estilo" });
    createManualTransaction(db, { accountId: wallet, date: "2026-05-20", description: "Tintas", amountCents: -50_00, categoryId: id });
    deleteCategory(db, id);
    const tx = db.select().from(transactions).where(eq(transactions.description, "Tintas")).get();
    expect(tx).toMatchObject({ categoryId: "outros", needsReview: true });
  });
});
