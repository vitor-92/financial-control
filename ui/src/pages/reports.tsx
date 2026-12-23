import { AccountsOverview } from "@/components/app/accounts-overview";
import { CashflowChart } from "@/components/app/cashflow-chart";
import { CategoryBars } from "@/components/app/category-bars";
import { MonthPicker, useMonth } from "@/components/layout/month-picker";
import { Loading } from "@/components/ui/loading";
import { Money } from "@/components/ui/money";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { useScreen, useShell } from "@/lib/backend";
import { formatMonth, percent } from "@/lib/format";

export function ReportsPage() {
  const { scope } = useShell();
  const month = useMonth();
  const d = useScreen("reports", { month });
  if (!d) return <Loading />;
  const { series, categories: breakdown, accounts: perAccount } = d;

  return (
    <>
      <PageHeader title="Relatórios" subtitle={`${scope.kind === "all" ? "Todas as contas" : scope.label} · 12 meses de fluxo de caixa, gastos por categoria e por conta.`} actions={<MonthPicker month={month} basePath="/relatorios" />} />
      <div className="grid grid-cols-1 gap-4">
        <Card>
          <CardTitle hint={<>12 meses: receitas <Money cents={d.incomeCents} /> · despesas <Money cents={d.expenseCents} /> · investido <Money cents={d.investedCents} /></>}>Fluxo de caixa</CardTitle>
          <CashflowChart data={series} />
        </Card>
        {perAccount.length > 1 ? (
          <Card>
            <CardTitle hint="Entradas e saídas do mês em cada conta — clique para ver só uma">Por conta — {formatMonth(month)}</CardTitle>
            <AccountsOverview rows={perAccount} />
          </Card>
        ) : null}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card>
            <CardTitle hint="Variação vs. mês anterior quando ≥ 10%">Gastos por categoria — {formatMonth(month)}</CardTitle>
            <CategoryBars rows={breakdown} month={month} limit={30} />
          </Card>
          {/* Table view of the chart above: the accessible, exact-numbers twin. */}
          <Card className="relative overflow-x-auto">
            <CardTitle>Mês a mês</CardTitle>
            <table className="w-full min-w-[480px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-ink-2">
                <tr>
                  <th className="py-2 font-medium">Mês</th>
                  <th className="py-2 text-right font-medium">Receitas</th>
                  <th className="py-2 text-right font-medium">Despesas</th>
                  <th className="py-2 text-right font-medium">Investido</th>
                  <th className="py-2 text-right font-medium">Poupança</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {[...series].reverse().map((s) => (
                  <tr key={s.month}>
                    <td className="py-2">{formatMonth(s.month)}</td>
                    <td className="py-2 text-right"><Money cents={s.incomeCents} /></td>
                    <td className="py-2 text-right"><Money cents={s.expenseCents} /></td>
                    <td className="py-2 text-right"><Money cents={s.investedCents} /></td>
                    <td className="py-2 text-right tabular">{percent(s.savingsRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      </div>
    </>
  );
}
