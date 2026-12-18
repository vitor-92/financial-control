import Link from "next/link";
import { CashflowChart } from "@/components/app/cashflow-chart";
import { CategoryBars } from "@/components/app/category-bars";
import { AccountsOverview } from "@/components/app/accounts-overview";
import { BankPicker } from "@/components/app/connect-bank-button";
import { ScopeButton } from "@/components/app/scope-button";
import { SyncButton } from "@/components/app/sync-button";
import { MonthPicker, resolveMonth } from "@/components/layout/month-picker";
import { IconChip } from "@/components/ui/icon";
import { Money } from "@/components/ui/money";
import { ButtonLink, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { BUDGET_LABEL, budgetTone, GOAL_LABEL, goalTone, Progress, StatusPill } from "@/components/ui/status";
import { formatDay, monthOf, today } from "@/core/dates";
import { db } from "@/db/client";
import { env, isPluggyConfigured } from "@/lib/env";
import { lastSyncRun } from "@/server/accounts";
import { dashboard } from "@/server/insights";
import { currentScope } from "./current-scope";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const month = resolveMonth((await searchParams).m);
  const scope = await currentScope();
  const scoped = scope.kind !== "all";
  const d = dashboard(db(), month, today(), scope);
  const lastSync = lastSyncRun(db());
  const hasData = d.series.some((s) => s.incomeCents || s.expenseCents);
  const isCurrent = monthOf(today()) === month;

  return (
    <>
      <PageHeader
        title={scoped ? scope.label : "Visão geral"}
        subtitle={lastSync ? `Última sincronização: ${new Date(lastSync.startedAt).toLocaleString("pt-BR")}` : "Ainda não sincronizado"}
        actions={
          <>
            <MonthPicker month={month} basePath="/" />
            {isPluggyConfigured() ? <SyncButton /> : null}
          </>
        }
      />

      {!hasData ? (
        <EmptyState
          title={scoped ? `Sem movimentações em ${scope.label}` : "Comece conectando suas instituições"}
          action={
            scoped ? (
              <ScopeButton scopeKey="all" className="text-sm font-medium text-brand">
                Ver todas as contas
              </ScopeButton>
            ) : isPluggyConfigured() ? (
              <BankPicker includeSandbox={env().PLUGGY_INCLUDE_SANDBOX} />
            ) : (
              <ButtonLink href="/contas">Configurar</ButtonLink>
            )
          }
        >
          {scoped ? (
            "Nenhuma transação desta seleção nos últimos 6 meses. Troque a visualização na barra lateral."
          ) : (
            <>
              Conecte quantos bancos, cartões e corretoras quiser via Open Finance (Pluggy) — depois veja tudo junto ou uma conta por vez. Para explorar sem banco, rode <code>npm run db:seed</code>.
            </>
          )}
        </EmptyState>
      ) : (
        <div className="grid gap-4">
          {d.reviewCount > 0 ? (
            <Link href="/transacoes?revisar=1" className="flex items-center justify-between rounded-2xl border border-line bg-surface px-5 py-3 text-sm hover:bg-surface-2">
              <span>
                <strong>{d.reviewCount}</strong> transações novas aguardando revisão
              </span>
              <span className="font-medium text-brand">Revisar →</span>
            </Link>
          ) : null}

          {/* Hero numbers */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* "Seguro para gastar" is a household number: only meaningful in the consolidated view. */}
            {isCurrent && !scoped ? (
              <Stat label="Seguro para gastar" cents={d.planning.safe.safeToSpendCents} hint="renda − gastos − contas a vencer − metas" emphasize />
            ) : (
              <Stat label="Resultado do mês" cents={d.summary.netCents} hint={scoped ? `receitas − despesas em ${scope.label}` : "receitas − despesas"} emphasize />
            )}
            <Stat label="Receitas" cents={d.summary.incomeCents} />
            <Stat label="Despesas" cents={d.summary.expenseCents} hint={d.summary.investedCents > 0 ? `+ ${formatInvested(d.summary.investedCents)} investidos` : undefined} />
            <Stat
              label="Taxa de poupança"
              text={d.summary.savingsRate == null ? "—" : `${Math.round(d.summary.savingsRate * 100)}%`}
              hint={`${scoped ? "Saldo da seleção" : "Patrimônio líquido"}: ${formatInvested(d.netWorth.netWorthCents)}`}
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-5">
            <Card className="xl:col-span-3">
              <CardTitle hint="Últimos 6 meses (transferências e investimentos não contam como despesa)">Fluxo de caixa</CardTitle>
              <CashflowChart data={d.series} />
            </Card>
            <Card className="xl:col-span-2">
              <CardTitle action={<Link href={`/relatorios?m=${month}`} className="text-xs font-medium text-brand">Ver tudo</Link>}>Onde o dinheiro foi</CardTitle>
              {d.categories.length ? <CategoryBars rows={d.categories} month={month} limit={6} /> : <p className="text-sm text-ink-2">Sem despesas neste mês.</p>}
            </Card>
          </div>

          {d.accounts.length > 1 || !scoped ? (
            <Card>
              <CardTitle
                hint={d.accounts.length > 1 ? "Clique numa instituição ou conta para ver só ela" : undefined}
                action={<Link href="/contas" className="text-xs font-medium text-brand">Gerenciar contas</Link>}
              >
                {scoped ? `Contas em ${scope.label}` : "Suas contas"}
              </CardTitle>
              <AccountsOverview rows={d.accounts} />
            </Card>
          ) : null}

          <div className="grid gap-4 xl:grid-cols-3">
            <Card>
              <CardTitle hint={scoped ? "Consolidado: todas as contas" : undefined} action={<Link href={`/orcamentos?m=${month}`} className="text-xs font-medium text-brand">Gerenciar</Link>}>Orçamentos</CardTitle>
              {d.budgets.length === 0 ? (
                <p className="text-sm text-ink-2">
                  Nenhum orçamento. <Link href="/orcamentos" className="text-brand">Criar a partir do seu histórico →</Link>
                </p>
              ) : (
                <ul className="flex flex-col gap-4">
                  {d.budgets.slice(0, 5).map((b) => (
                    <li key={b.budget.id}>
                      <div className="mb-1.5 flex items-center justify-between text-sm">
                        <span className="font-medium">{b.category.name}</span>
                        <StatusPill tone={budgetTone(b.status.health)} label={BUDGET_LABEL[b.status.health]} />
                      </div>
                      <Progress value={b.status.usedRatio} tone={budgetTone(b.status.health)} marker={b.status.elapsedRatio} label={`${b.category.name}: orçamento usado`} />
                      <p className="mt-1 text-xs text-ink-2">
                        <Money cents={b.spentCents} /> de <Money cents={b.status.availableCents} />
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardTitle hint={scoped ? "Consolidado: todas as contas" : undefined} action={<Link href="/metas" className="text-xs font-medium text-brand">Ver metas</Link>}>Metas</CardTitle>
              {d.goals.length === 0 ? (
                <p className="text-sm text-ink-2">
                  Defina um objetivo — reserva, viagem, imóvel. <Link href="/metas" className="text-brand">Criar meta →</Link>
                </p>
              ) : (
                <ul className="flex flex-col gap-4">
                  {d.goals.slice(0, 4).map((g) => (
                    <li key={g.goal.id} className="flex items-center gap-3">
                      <IconChip name={g.goal.icon} color={g.goal.color} />
                      <div className="min-w-0 flex-1">
                        <div className="mb-1.5 flex items-center justify-between gap-2 text-sm">
                          <span className="truncate font-medium">{g.goal.name}</span>
                          <span className="tabular text-xs text-ink-2">{Math.round(g.progress.progressRatio * 100)}%</span>
                        </div>
                        <Progress value={g.progress.progressRatio} tone={goalTone(g.progress.health)} label={`Progresso de ${g.goal.name}`} />
                        <div className="mt-1">
                          <StatusPill tone={goalTone(g.progress.health)} label={GOAL_LABEL[g.progress.health]} />
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardTitle action={<Link href="/recorrentes" className="text-xs font-medium text-brand">Ver todas</Link>} hint={scoped ? "Previstas no mês · todas as contas" : "Previstas para o restante do mês"}>
                Próximas contas
              </CardTitle>
              {d.planning.upcoming.length === 0 ? (
                <p className="text-sm text-ink-2">Nenhuma conta recorrente prevista.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {d.planning.upcoming.slice(0, 6).map((r) => (
                    <li key={r.key} className="flex items-center justify-between py-2 text-sm">
                      <span className="truncate">{r.label}</span>
                      <span className="flex items-center gap-3">
                        <span className="text-xs text-ink-2">{formatDay(r.nextDate)}</span>
                        <Money cents={-r.averageAmountCents} className="font-medium" />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function formatInvested(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(cents / 100);
}

function Stat({ label, cents, text, hint, emphasize }: { label: string; cents?: number; text?: string; hint?: string; emphasize?: boolean }) {
  return (
    <Card className={emphasize ? "border-brand/40" : undefined}>
      <p className="text-xs font-medium uppercase tracking-wide text-ink-2">{label}</p>
      <p className={`mt-2 text-2xl font-semibold tracking-tight ${cents != null && cents < 0 ? "text-critical-ink" : ""}`}>
        {cents != null ? <Money cents={cents} /> : text}
      </p>
      {hint ? <p className="mt-1 text-xs text-ink-2">{hint}</p> : null}
    </Card>
  );
}
