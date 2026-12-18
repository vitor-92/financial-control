import type { Metadata } from "next";
import { EditableBudget } from "@/components/app/budget-editor";
import { ConsolidatedNotice } from "@/components/app/consolidated-notice";
import { BudgetForm, DeleteButton, QuickBudgetButton } from "@/components/app/forms";
import { MonthPicker, resolveMonth } from "@/components/layout/month-picker";
import { IconChip } from "@/components/ui/icon";
import { Money } from "@/components/ui/money";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { BUDGET_LABEL, budgetTone, Progress, StatusPill } from "@/components/ui/status";
import { db } from "@/db/client";
import { currentScope } from "../current-scope";
import { budgetSuggestions, listBudgets } from "@/server/budgets";
import { categoryIndex } from "@/server/insights";

export const metadata: Metadata = { title: "Orçamentos" };

export default async function BudgetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const scope = await currentScope();
  const month = resolveMonth((await searchParams).m);
  const views = listBudgets(db(), month);
  const suggestions = budgetSuggestions(db(), month);
  const budgeted = new Set(views.map((v) => v.category.id));
  const expenseCats = [...categoryIndex(db()).values()].filter((c) => c.kind === "expense" && !budgeted.has(c.id));
  const totalLimit = views.reduce((s, v) => s + v.status.availableCents, 0);
  const totalSpent = views.reduce((s, v) => s + v.spentCents, 0);

  return (
    <>
      <PageHeader title="Orçamentos" subtitle="Limites mensais por categoria, com ritmo de gasto e rollover." actions={<MonthPicker month={month} basePath="/orcamentos" />} />
      <ConsolidatedNotice scope={scope} what="Orçamentos" />

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="flex flex-col gap-4 xl:col-span-2">
          {views.length === 0 ? (
            <EmptyState title="Nenhum orçamento ainda">Use as sugestões ao lado — elas vêm da mediana dos seus últimos 3 meses.</EmptyState>
          ) : (
            <>
              <Card>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm text-ink-2">Total orçado no mês</p>
                  <p className="text-lg font-semibold">
                    <Money cents={totalSpent} /> <span className="text-sm font-normal text-ink-2">de</span> <Money cents={totalLimit} />
                  </p>
                </div>
                <div className="mt-3">
                  <Progress value={totalLimit ? totalSpent / totalLimit : 0} label="Orçamento total usado" />
                </div>
              </Card>
              <Card className="p-0">
                <ul className="divide-y divide-line">
                  {views.map((v) => (
                    <li key={v.budget.id} className="flex items-center gap-4 px-5 py-4">
                      <IconChip name={v.category.icon} color={v.category.color} />
                      <EditableBudget
                        categoryId={v.category.id}
                        categoryName={v.category.name}
                        amountCents={v.budget.amountCents}
                        rollover={v.budget.rollover}
                        actions={<DeleteButton kind="budget" id={v.category.id} label="Remover orçamento" />}
                      >
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">{v.category.name}</span>
                          <StatusPill tone={budgetTone(v.status.health)} label={BUDGET_LABEL[v.status.health]} />
                        </div>
                        <Progress value={v.status.usedRatio} tone={budgetTone(v.status.health)} marker={v.status.elapsedRatio} label={`${v.category.name}: orçamento usado`} />
                        <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs text-ink-2">
                          <span>
                            <Money cents={v.spentCents} /> de <Money cents={v.status.availableCents} />
                            {v.budget.rollover && v.carryoverCents !== 0 ? (
                              <>
                                {" "}
                                (inclui <Money cents={v.carryoverCents} signed /> acumulado)
                              </>
                            ) : null}
                          </span>
                          <span>
                            {v.status.remainingCents >= 0 ? (
                              <>
                                Restam <Money cents={v.status.remainingCents} />
                                {v.status.dailyAllowanceCents > 0 ? (
                                  <>
                                    {" "}
                                    · <Money cents={v.status.dailyAllowanceCents} />/dia
                                  </>
                                ) : null}
                              </>
                            ) : (
                              <>
                                Excedeu <Money cents={-v.status.remainingCents} />
                              </>
                            )}
                            {v.status.health === "atencao" && v.status.elapsedRatio < 1 ? (
                              <>
                                {" "}
                                · projeção <Money cents={v.status.projectedCents} />
                              </>
                            ) : null}
                          </span>
                        </div>
                      </EditableBudget>
                    </li>
                  ))}
                </ul>
              </Card>
              <p className="text-xs text-ink-3">A marca vertical em cada barra indica quanto do mês já passou — barra além da marca = gastando mais rápido que o planejado.</p>
            </>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardTitle>Novo orçamento</CardTitle>
            <BudgetForm categories={expenseCats} />
          </Card>
          {suggestions.length ? (
            <Card>
              <CardTitle hint="Mediana dos últimos 3 meses, arredondada">Sugestões do seu histórico</CardTitle>
              <ul className="flex flex-col gap-2">
                {suggestions.slice(0, 8).map((s) => (
                  <li key={s.category.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{s.category.name}</span>
                    <QuickBudgetButton categoryId={s.category.id} amountCents={s.suggestedCents} />
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
