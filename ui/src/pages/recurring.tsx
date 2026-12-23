import { Loading } from "@/components/ui/loading";
import { Money } from "@/components/ui/money";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { useScreen, useShell } from "@/lib/backend";
import { formatDay, percent, plural } from "@/lib/format";
import type { RecurringSeries } from "@/lib/types";

const CADENCE: Record<string, string> = { semanal: "Semanal", quinzenal: "Quinzenal", mensal: "Mensal", bimestral: "Bimestral", anual: "Anual" };

export function RecurringPage() {
  const { scope } = useShell();
  const d = useScreen("recurring");
  if (!d) return <Loading />;
  const all = d.series;
  const names = new Map(d.categories.map((c) => [c.id, c.name]));
  const active = all.filter((s) => s.isActive);
  const bills = active.filter((s) => s.direction === "out");
  const income = active.filter((s) => s.direction === "in");
  const inactive = all.filter((s) => !s.isActive && s.direction === "out");
  const subscriptions = bills.filter((b) => b.categoryId === "assinaturas").length;

  return (
    <>
      <PageHeader
        title="Recorrentes"
        subtitle={
          <>
            {scope.kind !== "all" ? `${scope.label} · ` : ""}Detectadas automaticamente no seu histórico · custo fixo de <Money cents={d.fixedMonthlyCents} className="font-medium text-ink" />/mês
            {subscriptions ? (
              <>
                {" "}· {plural(subscriptions, "assinatura", "assinaturas")} = <Money cents={d.subscriptionsMonthlyCents} />/mês
              </>
            ) : null}
          </>
        }
      />
      {all.length === 0 ? (
        <EmptyState title="Nada detectado ainda">Precisamos de pelo menos 3 ocorrências regulares para identificar uma conta recorrente.</EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          <SeriesTable title="Contas e assinaturas" series={bills} names={names} />
          {income.length ? <SeriesTable title="Entradas recorrentes" series={income} names={names} /> : null}
          {inactive.length ? <SeriesTable title="Parecem ter sido canceladas" hint="Sem cobrança no ciclo esperado" series={inactive} names={names} /> : null}
        </div>
      )}
    </>
  );
}

function SeriesTable({ title, hint, series, names }: { title: string; hint?: string; series: RecurringSeries[]; names: Map<string, string> }) {
  return (
    <Card className="relative overflow-x-auto">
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
                  {(s.categoryId && names.get(s.categoryId)) || "—"} · {s.occurrences} ocorrências
                </span>
              </td>
              <td className="py-2.5">
                <Badge>{CADENCE[s.cadence]}</Badge>
              </td>
              <td className="py-2.5 text-ink-2">{s.isActive ? formatDay(s.nextDate) : `última: ${formatDay(s.lastDate)}`}</td>
              <td className="py-2.5 text-ink-2">{percent(s.confidence)}</td>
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
