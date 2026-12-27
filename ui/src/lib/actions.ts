import { call, errorText } from "./backend";
import type { CategorizationPlan } from "./types";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

type Fields = Record<string, unknown>;

/** Runs an action by name. Fields go as typed: Rust validates and converts them. */
export async function run(name: string, fields: Fields | FormData = {}): Promise<ActionResult> {
  try {
    const reply = await call<{ message?: string } | null>(name, fields instanceof FormData ? Object.fromEntries(fields) : fields);
    return { ok: true, message: reply?.message };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
}

const form = (name: string) => (fields: FormData) => run(name, fields);
const byId = (name: string) => (id: string) => run(name, { id });

export const syncNowAction = () => run("sync");
export const syncConnectionAction = (connectionId: string) => run("sync", { connectionId });
export const importConnectionAction = (connectionId: string) => run("sync", { connectionId, connected: true });

export const setTransactionCategoryAction = (id: string, categoryId: string) => run("transaction_set_category", { ids: [id], categoryId });
export const setExcludedAction = (id: string, excluded: boolean) => run("transaction_set_excluded", { id, excluded });
export const markReviewedAction = (ids: string[]) => run("transactions_mark_reviewed", { ids });
export const createManualTransactionAction = form("transaction_create");
export const deleteTransactionAction = byId("transaction_delete");

export const createRuleAction = form("rule_create");
export const toggleRuleAction = (id: string, enabled: boolean) => run("rule_toggle", { id, enabled });
export const deleteRuleAction = byId("rule_delete");
export const reapplyRulesAction = () => run("rules_reapply");

export async function interpretCategorizationAction(instruction: string): Promise<{ ok: true; plan: CategorizationPlan } | { ok: false; error: string }> {
  try {
    return { ok: true, plan: await call<CategorizationPlan>("assistant_interpret", { instruction }) };
  } catch (error) {
    return { ok: false, error: errorText(error) };
  }
}
export const applyCategorizationAction = (command: CategorizationPlan["command"]) => run("assistant_apply", { command });

export const createCategoryAction = form("category_create");
export const updateCategoryAction = (id: string, fields: Fields) => run("category_update", { ...fields, id });
export const deleteCategoryAction = byId("category_delete");

export const upsertBudgetAction = form("budget_save");
export const quickBudgetAction = (categoryId: string, amountCents: number) => run("budget_save", { categoryId, amountCents });
export const deleteBudgetAction = (categoryId: string) => run("budget_delete", { categoryId });

export const createGoalAction = form("goal_create");
export const addContributionAction = form("goal_contribute");
export const archiveGoalAction = byId("goal_archive");

export const createManualAccountAction = form("account_create");
export const renameAccountAction = (id: string, name: string) => run("account_rename", { id, name });
export const toggleAccountHiddenAction = (id: string, hidden: boolean) => run("account_set_hidden", { id, hidden });
export const renameConnectionAction = (id: string, name: string) => run("connection_rename", { id, name });
export const disconnectAction = byId("connection_remove");
export const setExpectedIncomeAction = form("expected_income_set");
