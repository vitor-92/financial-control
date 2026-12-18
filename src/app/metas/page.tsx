import type { Metadata } from "next";
import { ConsolidatedNotice } from "@/components/app/consolidated-notice";
import { ContributionForm, DeleteButton, GoalForm } from "@/components/app/forms";
import { IconChip } from "@/components/ui/icon";
import { Money } from "@/components/ui/money";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { GOAL_LABEL, goalTone, Progress, StatusPill } from "@/components/ui/status";
import { formatMonth } from "@/core/dates";
import { db } from "@/db/client";
import { currentScope } from "../current-scope";
import { listAccounts } from "@/server/accounts";
import { listGoals } from "@/server/goals";

export const metadata: Metadata = { title: "Metas" };

export default async function GoalsPage() {
  const scope = await currentScope();
  const goals = listGoals(db());
  const accounts = listAccounts(db())
    .filter(({ account }) => account.type !== "CREDIT")
    .map(({ account }) => ({ id: account.id, name: account.displayName ?? account.name }));
  const monthlyNeed = goals.filter((g) => g.goal.status === "active").reduce((s, g) => s + (g.progress.requiredMonthlyCents ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Metas"
        subtitle={
          monthlyNeed > 0 ? (
            <>
              Para cumprir todos os prazos, guarde <Money cents={monthlyNeed} className="font-medium text-ink" /> por mês.
            </>
          ) : (
            "Objetivos de economia com prazo, ritmo e projeção."
          )
        }
      />
      <ConsolidatedNotice scope={scope} what="Metas" />
      <div className="grid gap-4">
        {goals.length === 0 ? <EmptyState title="Nenhuma meta ainda">Comece por uma reserva de emergência: 3 a 6 meses do seu custo fixo.</EmptyState> : null}
        <div className="grid gap-4 lg:grid-cols-2">
          {goals.map((g) => (
            <Card key={g.goal.id}>
              <div className="flex items-start gap-3">
                <IconChip name={g.goal.icon} color={g.goal.color} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="font-semibold">{g.goal.name}</h2>
                      <StatusPill tone={goalTone(g.progress.health)} label={GOAL_LABEL[g.progress.health]} />
                    </div>
                    <DeleteButton kind="archiveGoal" id={g.goal.id} label="Arquivar meta" />
                  </div>
                  <p className="mt-3 text-2xl font-semibold tracking-tight">
                    <Money cents={g.savedCents} /> <span className="text-sm font-normal text-ink-2">de</span> <Money cents={g.goal.targetCents} className="text-base font-medium text-ink-2" />
                  </p>
                  <div className="mt-2">
                    <Progress value={g.progress.progressRatio} tone={goalTone(g.progress.health)} label={`Progresso de ${g.goal.name}`} />
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <Metric label="Prazo">{g.goal.targetDate ? `${formatMonth(g.goal.targetDate.slice(0, 7))} (${g.progress.monthsLeft} meses)` : "Sem prazo"}</Metric>
                    <Metric label="Necessário/mês">{g.progress.requiredMonthlyCents != null ? <Money cents={g.progress.requiredMonthlyCents} /> : "—"}</Metric>
                    <Metric label="Seu ritmo (3 meses)">
                      <Money cents={g.progress.averageMonthlyCents} />
                    </Metric>
                    <Metric label="Previsão de conclusão">{g.progress.projectedMonth ? formatMonth(g.progress.projectedMonth) : "—"}</Metric>
                  </dl>
                  <div className="mt-4 border-t border-line pt-3">
                    {g.linkedAccountName ? <p className="mb-2 text-xs text-ink-2">Saldo acompanha a conta “{g.linkedAccountName}”. Registre aportes para medir o ritmo.</p> : null}
                    <ContributionForm goalId={g.goal.id} />
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
        <Card>
          <CardTitle>Nova meta</CardTitle>
          <GoalForm accounts={accounts} />
        </Card>
      </div>
    </>
  );
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}
