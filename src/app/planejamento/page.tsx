import type { Metadata } from "next";
import { ConsolidatedNotice } from "@/components/app/consolidated-notice";
import { ExpectedIncomeForm } from "@/components/app/forms";
import { Money } from "@/components/ui/money";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { GROUP_LABELS } from "@/core/categories";
import { monthOf, today } from "@/core/dates";
import { monthsToTarget } from "@/core/goals";
import { db } from "@/db/client";
import { currentScope } from "../current-scope";
import { planningSnapshot } from "@/server/insights";
import { getSetting } from "@/server/settings";

export const metadata: Metadata = { title: "Planejamento" };

export default async function PlanningPage() {
  const scope = await currentScope();
  const month = monthOf(today());
  const p = planningSnapshot(db(), month);
  const income = p.averageIncomeCents;
  const reserveTarget = p.reserve.targetCents;
  const lifestyleExcess = Math.max(0, p.split.lines.find((l) => l.group === "estilo")!.deltaCents);

  return (
    <>
      <PageHeader title="Planejamento" subtitle="Regra 50/30/20 aplicada à média dos últimos 3 meses fechados." />
      <ConsolidatedNotice scope={scope} what="O planejamento 50/30/20 e o “seguro para gastar”" />
      {p.unseenCardCents > 0 ? (
        <Card className="mb-4 text-sm">
          Você paga cerca de <Money cents={p.unseenCardCents} className="font-semibold" />/mês em fatura de cartão, mas nenhum cartão está cadastrado. As compras dele não entram nestes números: conecte ou
          importe o cartão para o gasto real aparecer.
        </Card>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardTitle hint={<>Renda média: <Money cents={income} /></>}>Como sua renda está dividida</CardTitle>
          <div className="flex flex-col gap-5">
            {p.split.lines.map((l) => {
              const over = l.group === "financeiro" ? l.deltaCents < 0 : l.deltaCents > 0;
              return (
                <div key={l.group}>
                  <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium">{GROUP_LABELS[l.group]}</span>
                    <span className="text-ink-2">
                      <Money cents={l.actualCents} className="font-medium text-ink" /> · {Math.round(l.actualRatio * 100)}% (meta {Math.round(l.targetRatio * 100)}% = <Money cents={l.targetCents} />)
                    </span>
                  </div>
                  {/* Actual vs. target on one scale: bar = actual, tick = target */}
                  <div className="relative h-2.5 rounded-full bg-surface-2" role="img" aria-label={`${GROUP_LABELS[l.group]}: ${Math.round(l.actualRatio * 100)}% da renda, meta ${Math.round(l.targetRatio * 100)}%`}>
                    <div className={`h-full rounded-full ${over ? "bg-warning" : "bg-series-1"}`} style={{ width: `${Math.min(100, l.actualRatio * 100)}%` }} />
                    <div className="absolute top-[-3px] h-[calc(100%+6px)] w-0.5 bg-ink" style={{ left: `${l.targetRatio * 100}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <ul className="mt-6 flex flex-col gap-2 border-t border-line pt-4 text-sm">
            {p.split.insights.map((i) => (
              <li key={i}>• {i}</li>
            ))}
          </ul>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardTitle hint="Seu número do mês">Seguro para gastar</CardTitle>
            <p className={`text-3xl font-semibold tracking-tight ${p.safe.safeToSpendCents < 0 ? "text-critical-ink" : ""}`}>
              <Money cents={p.safe.safeToSpendCents} />
            </p>
            <dl className="mt-4 flex flex-col gap-1.5 text-sm">
              {p.safe.breakdown.map((b) => (
                <div key={b.label} className="flex justify-between">
                  <dt className="text-ink-2">{b.label}</dt>
                  <dd>
                    <Money cents={b.cents} signed={b.cents > 0} />
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card>
            <CardTitle>Renda de referência</CardTitle>
            <ExpectedIncomeForm currentCents={getSetting(db(), "expectedMonthlyIncomeCents")} />
          </Card>
        </div>

        <Card>
          <CardTitle hint="6 meses do que a casa precisa para funcionar">Reserva de emergência ideal</CardTitle>
          <p className="text-2xl font-semibold"><Money cents={reserveTarget} /></p>
          <p className="mt-1 text-sm text-ink-2">
            Base: <Money cents={p.reserve.monthlyBaseCents} />/mês de gastos essenciais.
            {p.fixedMonthlyCents > 0 ? <> Contas recorrentes detectadas: <Money cents={p.fixedMonthlyCents} />/mês.</> : null}
          </p>
        </Card>
        <Card>
          <CardTitle hint="Se você cortar o excedente de estilo de vida">Potencial de economia</CardTitle>
          <p className="text-2xl font-semibold"><Money cents={lifestyleExcess} />/mês</p>
          <p className="mt-1 text-sm text-ink-2">
            {lifestyleExcess > 0 ? "Valor acima da fatia de 30% para desejos." : "Você já está dentro da meta de estilo de vida."}
          </p>
        </Card>
        <Card>
          <CardTitle hint="Aportando o que sobra hoje, rendendo ~0,8% a.m.">Simulação</CardTitle>
          <SavingsSim monthly={Math.max(0, income - p.split.lines.reduce((s, l) => s + (l.group === "financeiro" ? 0 : l.actualCents), 0))} target={reserveTarget} />
        </Card>
      </div>
    </>
  );
}

function SavingsSim({ monthly, target }: { monthly: number; target: number }) {
  if (target <= 0) return <p className="text-sm text-ink-2">Categorize seus gastos essenciais para calcular a reserva.</p>;
  const months = monthsToTarget({ startCents: 0, monthlyCents: monthly, targetCents: target, monthlyRate: 0.008 });
  return (
    <p className="text-sm">
      Guardando <Money cents={monthly} className="font-semibold" />/mês, você monta a reserva ideal em{" "}
      <strong>{months == null ? "—" : `${months} ${months === 1 ? "mês" : "meses"}`}</strong>.
    </p>
  );
}
