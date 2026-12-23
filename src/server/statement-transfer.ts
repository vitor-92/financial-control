import { and, asc, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { accounts, categories, transactions } from "@/db/schema";
import { categorize, loadRuleSpecs } from "./categorize";
import { newId } from "./ids";
import { exportStatement, parseStatement, type StatementFormat, type StatementRow } from "./statement-format";

export function importTransactions(db: DB, accountId: string, format: StatementFormat, bytes: Uint8Array) {
  const account = db.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!account || account.isHidden || account.source !== "manual") {
    throw new Error("Selecione uma conta manual visível para a importação.");
  }
  const rows = parseStatement(bytes, format, account.currency);

  return db.transaction((tx) => {
    const currentAccount = tx.select().from(accounts).where(eq(accounts.id, accountId)).get();
    if (!currentAccount || currentAccount.isHidden || currentAccount.currency !== account.currency || currentAccount.source !== "manual") {
      throw new Error("A conta foi alterada. Selecione novamente a conta.");
    }
    let inserted = 0;
    const ruleSpecs = loadRuleSpecs(db);
    const categoryIds = new Set(tx.select({ id: categories.id }).from(categories).all().map(({ id }) => id));
    for (const row of rows) {
      if (row.currency !== account.currency) throw new Error("A moeda do extrato é diferente da moeda da conta.");
      if (row.id) {
        const existing = tx.select({ accountId: transactions.accountId }).from(transactions).where(eq(transactions.id, row.id)).get();
        if (existing) {
          if (existing.accountId !== accountId) throw new Error("Um ID já pertence a outra conta do perfil.");
          continue;
        }
      }
      if (row.importFormat && row.importReference) {
        const existing = tx.select({ id: transactions.id }).from(transactions).where(and(
          eq(transactions.accountId, accountId),
          eq(transactions.importFormat, row.importFormat),
          eq(transactions.importReference, row.importReference),
        )).get();
        if (existing) continue;
      }
      if (row.categoryId && !categoryIds.has(row.categoryId)) {
        throw new Error("O CSV usa uma categoria ausente. Restaure o backup integral para preservar os vínculos.");
      }
      // The app's own CSV already carries categories and review state; bank files get the same
      // treatment as a sync, so the user's rules apply here too.
      const auto = row.id ? {} : automaticFields(row, accountId, ruleSpecs);
      tx.insert(transactions).values({ ...row, ...auto, accountId, id: row.id ?? newId() }).run();
      inserted++;
    }
    return { inserted, skipped: rows.length - inserted };
  }, { behavior: "immediate" });
}

function automaticFields(row: StatementRow, accountId: string, ruleSpecs: ReturnType<typeof loadRuleSpecs>) {
  const cat = categorize(
    { description: row.description, descriptionRaw: null, merchantName: row.merchantName ?? null, amountCents: row.amountCents, accountId, pluggyCategoryId: null },
    ruleSpecs,
  );
  return {
    categoryId: cat.categoryId,
    categorySource: cat.categorySource,
    needsReview: cat.needsReview,
    isExcluded: cat.isExcluded ?? false,
    description: cat.description ?? row.description,
  };
}

export function exportTransactions(db: DB, accountId: string) {
  const account = db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.id, accountId), eq(accounts.isHidden, false))).get();
  if (!account) throw new Error("Selecione uma conta visível para a exportação.");
  return exportStatement(db.select().from(transactions).where(eq(transactions.accountId, accountId))
    .orderBy(asc(transactions.date), asc(transactions.id)).all());
}
