"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { parseScope, scopeKey } from "@/core/scope";
import { parseBRL } from "@/core/money";
import { db } from "@/db/client";
import { isAssistantConfigured, isPluggyConfigured } from "@/lib/env";
import { pluggy } from "@/integrations/pluggy/client";
import { createManualAccount, removeConnection, renameConnection, updateAccount } from "@/server/accounts";
import { deleteBudget, upsertBudget } from "@/server/budgets";
import { createCategory, deleteCategory, updateCategory } from "@/server/categories";
import { applyCommand, interpretCategorization, type CategorizationPlan } from "@/server/categorization-assistant";
import { claudeInterpreter } from "@/integrations/anthropic/categorization-interpreter";
import { CATEGORY_GROUPS, type CategoryGroup } from "@/db/schema";
import { reapplyRules } from "@/server/categorize";
import { addContribution, createGoal, deleteGoal, updateGoal } from "@/server/goals";
import { createRule, deleteRule, setRuleEnabled } from "@/server/rules";
import { setSetting } from "@/server/settings";
import { syncAll } from "@/server/sync/pluggy-sync";
import { SCOPE_COOKIE } from "./scope-cookie";
import { createManualTransaction, deleteManualTransaction, markReviewed, updateTransaction } from "@/server/transactions";

/**
 * Server actions: thin adapters from forms/UI to the service layer.
 * Rule of thumb (see .claude/rules/architecture.md): no business logic here —
 * parse input, call one service, revalidate, return a serializable result.
 */
export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

async function run(fn: () => void | string | Promise<void | string>): Promise<ActionResult> {
  try {
    const message = await fn();
    revalidatePath("/", "layout");
    return { ok: true, message: message ?? undefined };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Erro inesperado" };
  }
}

const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};

// --- Sync -------------------------------------------------------------------
export async function syncNowAction(): Promise<ActionResult> {
  if (!isPluggyConfigured()) return { ok: false, error: "Configure PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env." };
  return run(async () => {
    const r = await syncAll(db(), pluggy(), { trigger: "manual" });
    if (r.status === "error") throw new Error(r.log.at(-1) ?? "Falha na sincronização");
    return `+${r.transactionsCreated} novas · ${r.transactionsUpdated} atualizadas${r.status === "partial" ? " · algumas conexões precisam de atenção" : ""}`;
  });
}

export async function syncConnectionAction(connectionId: string): Promise<ActionResult> {
  if (!isPluggyConfigured()) return { ok: false, error: "Configure PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env." };
  return run(async () => {
    const r = await syncAll(db(), pluggy(), { trigger: "manual", itemIds: [connectionId] });
    if (r.status === "error") throw new Error(r.log.at(-1) ?? "Falha na sincronização");
    return `+${r.transactionsCreated} novas · ${r.transactionsUpdated} atualizadas`;
  });
}

// --- View scope (which accounts the pages show) ------------------------------
export async function setScopeAction(key: string): Promise<ActionResult> {
  return run(async () => {
    const jar = await cookies();
    // Normalized through the parser: only well-formed keys ever reach the cookie.
    jar.set(SCOPE_COOKIE, scopeKey(parseScope(key)), { path: "/", sameSite: "lax", httpOnly: true, maxAge: 60 * 60 * 24 * 365 });
  });
}

// --- Transactions ------------------------------------------------------------
export async function setTransactionCategoryAction(id: string, categoryId: string): Promise<ActionResult> {
  return run(() => void updateTransaction(db(), id, { categoryId }));
}

export async function updateTransactionAction(id: string, patch: { description?: string; notes?: string | null; isExcluded?: boolean }): Promise<ActionResult> {
  return run(() => void updateTransaction(db(), id, patch));
}

export async function markReviewedAction(ids: string[]): Promise<ActionResult> {
  return run(() => `${markReviewed(db(), ids)} revisadas`);
}

export async function createManualTransactionAction(fd: FormData): Promise<ActionResult> {
  return run(() => {
    const amount = parseBRL(str(fd, "amount") ?? "");
    const direction = str(fd, "direction") === "in" ? 1 : -1;
    createManualTransaction(db(), {
      accountId: str(fd, "accountId") ?? "",
      date: str(fd, "date") ?? "",
      description: str(fd, "description") ?? "",
      amountCents: Math.abs(amount) * direction,
      categoryId: str(fd, "categoryId"),
    });
  });
}

export async function deleteTransactionAction(id: string): Promise<ActionResult> {
  return run(() => void deleteManualTransaction(db(), id));
}

// --- Rules ------------------------------------------------------------------
export async function createRuleAction(fd: FormData): Promise<ActionResult> {
  return run(() => {
    const min = str(fd, "minAmount");
    const max = str(fd, "maxAmount");
    const { changed } = createRule(
      db(),
      {
        name: str(fd, "name") ?? str(fd, "pattern") ?? "",
        pattern: str(fd, "pattern") ?? "",
        matchType: (str(fd, "matchType") ?? "contains") as "contains",
        direction: (str(fd, "direction") ?? "any") as "any",
        minAmountCents: min ? Math.abs(parseBRL(min)) : null,
        maxAmountCents: max ? Math.abs(parseBRL(max)) : null,
        setCategoryId: str(fd, "setCategoryId"),
        setDescription: str(fd, "setDescription"),
        setExcluded: fd.get("setExcluded") === "on" ? true : null,
      },
      { applyToExisting: fd.get("applyToExisting") !== "off" },
    );
    return `Regra criada · ${changed} transações atualizadas`;
  });
}

export async function toggleRuleAction(id: string, enabled: boolean): Promise<ActionResult> {
  return run(() => void setRuleEnabled(db(), id, enabled));
}

export async function deleteRuleAction(id: string): Promise<ActionResult> {
  return run(() => void deleteRule(db(), id));
}

export async function reapplyRulesAction(): Promise<ActionResult> {
  return run(() => `${reapplyRules(db())} transações recategorizadas`);
}

// --- Categorization assistant & categories -----------------------------------
export async function interpretCategorizationAction(instruction: string): Promise<{ ok: true; plan: CategorizationPlan } | { ok: false; error: string }> {
  if (!isAssistantConfigured()) return { ok: false, error: "Assistente desativado: defina ANTHROPIC_API_KEY no .env e reinicie o app." };
  try {
    return await interpretCategorization(db(), instruction, claudeInterpreter());
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Erro inesperado" };
  }
}

export async function applyCategorizationAction(command: unknown): Promise<ActionResult> {
  return run(() => {
    const r = applyCommand(db(), command);
    return `${r.changed} transações → ${r.categoryName}${r.ruleCreated ? " · regra criada para as próximas" : ""}`;
  });
}

const asGroup = (v: string | null): CategoryGroup => (CATEGORY_GROUPS as readonly string[]).includes(v ?? "") ? (v as CategoryGroup) : "estilo";

export async function createCategoryAction(fd: FormData): Promise<ActionResult> {
  return run(() => {
    const r = createCategory(db(), { name: str(fd, "name") ?? "", group: asGroup(str(fd, "group")), color: str(fd, "color") ?? undefined });
    return r.created ? "Categoria criada" : "Já existia uma categoria com esse nome";
  });
}

export async function updateCategoryAction(id: string, patch: { name?: string; group?: string; color?: string }): Promise<ActionResult> {
  return run(() => void updateCategory(db(), id, { name: patch.name, color: patch.color, group: patch.group ? asGroup(patch.group) : undefined }));
}

export async function deleteCategoryAction(id: string): Promise<ActionResult> {
  return run(() => void deleteCategory(db(), id));
}

// --- Budgets ----------------------------------------------------------------
export async function upsertBudgetAction(fd: FormData): Promise<ActionResult> {
  return run(() =>
    upsertBudget(db(), {
      categoryId: str(fd, "categoryId") ?? "",
      amountCents: Math.abs(parseBRL(str(fd, "amount") ?? "")),
      rollover: fd.get("rollover") === "on",
    }),
  );
}

export async function quickBudgetAction(categoryId: string, amountCents: number): Promise<ActionResult> {
  return run(() => upsertBudget(db(), { categoryId, amountCents, rollover: false }));
}

export async function deleteBudgetAction(categoryId: string): Promise<ActionResult> {
  return run(() => void deleteBudget(db(), categoryId));
}

// --- Goals ------------------------------------------------------------------
export async function createGoalAction(fd: FormData): Promise<ActionResult> {
  return run(() => {
    const initial = str(fd, "initial");
    createGoal(db(), {
      name: str(fd, "name") ?? "",
      icon: str(fd, "icon") ?? "target",
      color: str(fd, "color") ?? "#10b981",
      targetCents: Math.abs(parseBRL(str(fd, "target") ?? "")),
      targetDate: str(fd, "targetDate"),
      linkedAccountId: str(fd, "linkedAccountId"),
      initialCents: initial ? Math.abs(parseBRL(initial)) : 0,
    });
  });
}

export async function addContributionAction(fd: FormData): Promise<ActionResult> {
  return run(() => {
    const amount = parseBRL(str(fd, "amount") ?? "");
    addContribution(db(), { goalId: str(fd, "goalId") ?? "", amountCents: fd.get("withdraw") === "on" ? -Math.abs(amount) : Math.abs(amount) });
  });
}

export async function archiveGoalAction(id: string): Promise<ActionResult> {
  return run(() => void updateGoal(db(), id, { status: "archived" }));
}

export async function deleteGoalAction(id: string): Promise<ActionResult> {
  return run(() => void deleteGoal(db(), id));
}

// --- Accounts & settings -------------------------------------------------------
export async function createManualAccountAction(fd: FormData): Promise<ActionResult> {
  return run(() => {
    const balance = str(fd, "balance");
    createManualAccount(db(), { name: str(fd, "name") ?? "", type: (str(fd, "type") ?? "BANK") as "BANK", balanceCents: balance ? parseBRL(balance) : 0 });
  });
}

export async function renameAccountAction(id: string, name: string): Promise<ActionResult> {
  const value = name.trim().slice(0, 80);
  return run(() => void updateAccount(db(), id, { displayName: value === "" ? null : value }));
}

export async function renameConnectionAction(id: string, name: string): Promise<ActionResult> {
  return run(() => void renameConnection(db(), id, name));
}

export async function toggleAccountHiddenAction(id: string, isHidden: boolean): Promise<ActionResult> {
  return run(() => void updateAccount(db(), id, { isHidden }));
}

export async function disconnectAction(connectionId: string): Promise<ActionResult> {
  return run(async () => {
    if (isPluggyConfigured()) {
      await pluggy()
        .deleteItem(connectionId)
        .catch(() => undefined); // already gone on Pluggy's side is fine
    }
    removeConnection(db(), connectionId);
  });
}

export async function setExpectedIncomeAction(fd: FormData): Promise<ActionResult> {
  return run(() => {
    const v = str(fd, "income");
    setSetting(db(), "expectedMonthlyIncomeCents", v ? Math.abs(parseBRL(v)) : 0);
  });
}
