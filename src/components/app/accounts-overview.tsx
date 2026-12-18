import { Money } from "@/components/ui/money";
import { scopeKey } from "@/core/scope";
import { connectionBrand } from "@/integrations/pluggy/institutions";
import { cn } from "@/lib/cn";
import type { AccountBreakdownRow } from "@/server/insights";
import { accountLabel } from "@/server/scope";
import { InstitutionLogo } from "./institution-logo";
import { ScopeButton } from "./scope-button";

const TYPE_LABEL = { BANK: "Conta", CREDIT: "Cartão", INVESTMENT: "Investimento", CASH: "Dinheiro" } as const;

type Group = { key: string; name: string; imageUrl: string | null; color: string | null; manual: boolean; rows: AccountBreakdownRow[] };

export function groupByInstitution(rows: AccountBreakdownRow[]): Group[] {
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const key = r.connection ? scopeKey({ kind: "connection", id: r.connection.id }) : "manual";
    const brand = r.connection ? connectionBrand(r.connection) : null;
    const g = groups.get(key) ?? {
      key,
      name: brand?.label ?? "Contas manuais",
      imageUrl: brand?.imageUrl ?? null,
      color: brand?.color ?? null,
      manual: !r.connection,
      rows: [],
    };
    g.rows.push(r);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/**
 * Per-institution / per-account view of the month. Each name switches the whole app to that
 * institution or account, so "uma conta por vez" is always one click away.
 */
export function AccountsOverview({ rows, interactive = true }: { rows: AccountBreakdownRow[]; interactive?: boolean }) {
  const groups = groupByInstitution(rows);
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.key}>
          <div className="mb-1 flex items-center gap-2">
            <InstitutionLogo name={g.name} imageUrl={g.imageUrl} color={g.color} manual={g.manual} size={22} />
            {interactive && groups.length > 1 ? (
              <ScopeButton scopeKey={g.key} className="text-sm font-semibold hover:text-brand" title={`Ver só ${g.name}`}>
                {g.name}
              </ScopeButton>
            ) : (
              <span className="text-sm font-semibold">{g.name}</span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <caption className="sr-only">Contas de {g.name}: saldo, entradas e saídas do mês</caption>
              <thead className="text-left text-xs text-ink-3">
                <tr>
                  <th className="py-1 font-medium">Conta</th>
                  <th className="py-1 text-right font-medium">Entradas</th>
                  <th className="py-1 text-right font-medium">Saídas</th>
                  <th className="py-1 text-right font-medium">Saldo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {g.rows.map(({ account, summary }) => {
                  const label = accountLabel(account);
                  const balance = account.type === "CREDIT" ? -account.balanceCents : account.balanceCents;
                  return (
                    <tr key={account.id}>
                      <td className="py-2 pr-2">
                        {interactive && rows.length > 1 ? (
                          <ScopeButton scopeKey={scopeKey({ kind: "account", id: account.id })} className="font-medium hover:text-brand" title={`Ver só ${label}`}>
                            {label}
                          </ScopeButton>
                        ) : (
                          <span className="font-medium">{label}</span>
                        )}
                        <span className="ml-1.5 text-xs text-ink-3">{TYPE_LABEL[account.type]}</span>
                      </td>
                      <td className="py-2 text-right">{summary.incomeCents ? <Money cents={summary.incomeCents} signed colored /> : <span className="text-ink-3">—</span>}</td>
                      <td className="py-2 text-right">{summary.expenseCents ? <Money cents={-summary.expenseCents} /> : <span className="text-ink-3">—</span>}</td>
                      <td className={cn("py-2 text-right font-medium", balance < 0 && "text-critical-ink")}>
                        <Money cents={balance} />
                        {account.type === "CREDIT" ? <span className="block text-[11px] font-normal text-ink-3">fatura</span> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
