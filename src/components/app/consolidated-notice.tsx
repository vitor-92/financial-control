import { Info } from "lucide-react";
import type { AccountScope } from "@/server/scope";
import { ScopeButton } from "./scope-button";

/**
 * Plans (budgets, goals, 50/30/20) are household-wide: a budget for "Mercado" counts every
 * card and account. When the user is viewing a single account/institution, say so explicitly
 * instead of silently mixing scoped and consolidated numbers.
 */
export function ConsolidatedNotice({ scope, what }: { scope: AccountScope; what: string }) {
  if (scope.kind === "all") return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-4 py-2.5 text-sm" role="note">
      <span className="flex items-center gap-2 text-ink-2">
        <Info size={15} aria-hidden />
        {what} sempre somam <strong className="font-medium text-ink">todas as contas</strong> — a seleção “{scope.label}” vale para as telas de movimentação.
      </span>
      <ScopeButton scopeKey="all" className="text-sm font-medium text-brand">
        Voltar para todas
      </ScopeButton>
    </div>
  );
}
