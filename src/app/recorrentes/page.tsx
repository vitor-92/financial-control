import type { Metadata } from "next";
import { Money } from "@/components/ui/money";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { formatDay } from "@/core/dates";
import { monthlyEquivalent } from "@/core/recurring";
import { db } from "@/db/client";
import { categoryIndex, recurringSeries } from "@/server/insights";
import { currentScope } from "../current-scope";

export const metadata: Metadata = { title: "Recorrentes" };

const CADENCE: Record<string, string> = { semanal: "Semanal", quinzenal: "Quinzenal", mensal: "Mensal", bimestral: "Bimestral", anual: "Anual" };

export default async function RecurringPage() {
  const scope = await currentScope();
  const all = recurringSeries(db(), undefined, scope);
  const cats = categoryIndex(db());
  const active = all.filter((s) => s.isActive);
  const bills = active.filter((s) => s.direction === "out");
  const income = active.filter((s) => s.direction === "in");
  const inactive = all.filter((s) => !s.isActive && s.direction === "out");
  const monthlyFixed = -bills.reduce((s, b) => s + monthlyEquivalent(b), 0);
  const subscriptions = bills.filter((b) => b.categoryId === "assinaturas");

  return (
    <>
      <PageHeader
        title="Recorrentes"
        subtitle={
          <>
            {scope.kind !== "all" ? `${scope.label} · ` : ""}Detectadas automaticamente no seu histórico · custo fixo de <Money cents={monthlyFixed} className="font-medium text-ink" />/mês
            {subscriptions.length ? (
              <>
                {" "}· {subscriptions.length} assinaturas = <Money cents={-subscriptions.reduce((s, b) => s + monthlyEquivalent(b), 0)} />/mês
              </>
            ) : null}
          </>
        }
      />
      {all.length === 0 ? (
        <EmptyState title="Nada detectado ainda">Precisamos de pelo menos 3 ocorrências regulares para identificar uma conta recorrente.</EmptyState>
      ) : (
        <div className="grid gap-4">
          <SeriesTable title="Contas e assinaturas" series={bills} cats={cats} />
          {income.length ? <SeriesTable title="Entradas recorrentes" series={income} cats={cats} /> : null}
          {inactive.length ? <SeriesTable title="Parecem ter sido canceladas" hint="Sem cobrança no ciclo esperado" series={inactive} cats={cats} /> : null}
        </div>
      )}
    </>
  );
}

function SeriesTable({ title, hint, series, cats }: { title: string; hint?: string; series: ReturnType<typeof recurringSeries>; cats: ReturnType<typeof categoryIndex> }) {
  return (
    <Card className="overflow-x-auto">
      <CardTitle hint={hint}>{title}</CardTitle>
      <table className="w-full min-w-[640px] text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-ink-2">
          <tr>
            <th className="py-2 font-medium">Descrição</th>
            <th className="py-2 font-medium">Frequência</th>
            <th className="py-2 font-medium">Próxima</th>
            <th className="py-2 font-medium">Confiança</th>
            <th className="py-2 text-right font-medium">Valor médio</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {series.map((s) => (
            <tr key={s.key}>
              <td className="py-2.5">
                <span className="font-medium">{s.label}</span>
                <span className="block text-xs text-ink-3">
                  {s.categoryId ? cats.get(s.categoryId)?.name : "—"} · {s.occurrences} ocorrências
                </span>
              </td>
              <td className="py-2.5">
                <Badge>{CADENCE[s.cadence]}</Badge>
              </td>
              <td className="py-2.5 text-ink-2">{s.isActive ? formatDay(s.nextDate) : `última: ${formatDay(s.lastDate)}`}</td>
              <td className="py-2.5 text-ink-2">{Math.round(s.confidence * 100)}%</td>
              <td className="py-2.5 text-right font-medium">
                <Money cents={s.averageAmountCents} signed colored />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
