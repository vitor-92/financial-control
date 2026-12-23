import type { Metadata } from "next";
import Link from "next/link";
import { ManualTransactionForm } from "@/components/app/forms";
import { CategorizationAssistant } from "@/components/app/categorization-assistant";
import { StatementTransfer } from "@/components/app/statement-transfer";
import { TransactionsTable } from "@/components/app/transactions-table";
import { MonthPicker, resolveMonth } from "@/components/layout/month-picker";
import { Money } from "@/components/ui/money";
import { Button, Card, EmptyState, inputClass, PageHeader } from "@/components/ui/primitives";
import { today } from "@/core/dates";
import { intersectAccounts } from "@/core/scope";
import { db } from "@/db/client";
import { isAssistantConfigured } from "@/lib/env";
import { cn } from "@/lib/cn";
import { categoryIndex } from "@/server/insights";
import { scopeTree } from "@/server/scope";
import { listTransactions } from "@/server/transactions";
import { currentScope } from "../current-scope";

export const metadata: Metadata = { title: "Transações" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const scope = await currentScope();
  const reviewOnly = one(sp.revisar) === "1";
  const month = resolveMonth(sp.m);
  const currentDate = today();
  const search = one(sp.q);
  const categoryId = one(sp.categoria);
  const accountId = one(sp.conta);
  const directionParam = one(sp.tipo);
  const direction = directionParam === "in" || directionParam === "out" ? directionParam : undefined;

  // The "Conta" filter narrows the global scope; it can never show accounts outside it.
  const accountIds = intersectAccounts(scope.accountIds, accountId);
  const { rows, total } = listTransactions(db(), {
    month: reviewOnly ? undefined : month,
    search,
    categoryId,
    accountIds: accountIds ? [...accountIds] : null,
    direction,
    needsReview: reviewOnly ? true : undefined,
    limit: 500,
  });
  const categories = [...categoryIndex(db()).values()];
  const net = rows.reduce((s, r) => s + (r.tx.isExcluded ? 0 : r.tx.amountCents), 0);

  // Account filter options = accounts inside the current scope, grouped by institution.
  const tree = scopeTree(db());
  const inScope = (id: string) => scope.accountIds === null || scope.accountIds.includes(id);
  const groups = [
    ...tree.institutions.map((i) => ({ label: i.brand.label, accounts: i.accounts.filter((a) => inScope(a.id)) })),
    { label: "Contas manuais", accounts: tree.manual.filter((a) => inScope(a.id)) },
  ].filter((g) => g.accounts.length);
  const statementAccounts = [
    ...tree.manual.filter((a) => inScope(a.id)).map((a) => ({ id: a.id, name: a.label, manual: true })),
    ...tree.institutions.flatMap((institution) => institution.accounts.filter((a) => inScope(a.id))
      .map((a) => ({ id: a.id, name: `${institution.brand.label} · ${a.label}`, manual: false }))),
  ];
  const manualAccounts = tree.manual.filter((a) => inScope(a.id) && (!accountId || a.id === accountId));
  const scopeAccountCount = groups.reduce((s, g) => s + g.accounts.length, 0);
  const filtersActive = Boolean(search || categoryId || accountId || direction);
  const keep = (extra: Record<string, string>) => new URLSearchParams({ ...(reviewOnly ? { revisar: "1" } : { m: month }), ...extra }).toString();

  return (
    <>
      <PageHeader
        title={reviewOnly ? "Revisar transações" : "Transações"}
        subtitle={
          <>
            {scope.kind !== "all" ? `${scope.label} · ` : ""}
            {total} transações · saldo do filtro <Money cents={net} signed />
          </>
        }
        actions={!reviewOnly ? <MonthPicker month={month} basePath="/transacoes" /> : <Link href="/transacoes" className="text-sm text-brand">Ver todas</Link>}
      />

      {!reviewOnly && isAssistantConfigured() ? <CategorizationAssistant enabled /> : null}
      {!reviewOnly ? <StatementTransfer accounts={statementAccounts} /> : null}

      {!reviewOnly && manualAccounts.length > 0 ? (
        <Card className="mb-4">
          <details>
            <summary className="cursor-pointer font-medium">Lançamento manual</summary>
            <div className="mt-3">
              <ManualTransactionForm
                accounts={manualAccounts.map((account) => ({ id: account.id, name: account.label }))}
                categories={categories}
                date={currentDate.startsWith(month) ? currentDate : month + "-01"}
              />
            </div>
          </details>
        </Card>
      ) : null}

      <form className="mb-4 flex flex-wrap gap-2" role="search">
        {!reviewOnly ? <input type="hidden" name="m" value={month} /> : <input type="hidden" name="revisar" value="1" />}
        <input name="q" defaultValue={search} placeholder="Buscar descrição, estabelecimento ou nota…" className={cn(inputClass, "min-w-[14rem] flex-[2_1_16rem]")} aria-label="Buscar" type="search" />
        <select name="categoria" defaultValue={categoryId ?? ""} className={cn(inputClass, "w-auto max-w-[14rem] flex-[1_1_10rem]")} aria-label="Categoria">
          <option value="">Todas as categorias</option>
          <option value="sem-categoria">Sem categoria</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {scopeAccountCount > 1 ? (
          <select name="conta" defaultValue={accountId ?? ""} className={cn(inputClass, "w-auto max-w-[16rem] flex-[1_1_10rem]")} aria-label="Conta">
            <option value="">{scope.kind === "all" ? "Todas as contas" : `Todas de ${scope.label}`}</option>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                    {a.number ? ` · ${a.number.slice(-4)}` : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        ) : null}
        <select name="tipo" defaultValue={direction ?? ""} className={cn(inputClass, "w-auto flex-[0_1_10rem]")} aria-label="Tipo">
          <option value="">Entradas e saídas</option>
          <option value="out">Só saídas</option>
          <option value="in">Só entradas</option>
        </select>
        <Button type="submit">Filtrar</Button>
        {filtersActive ? (
          <Link href={`/transacoes?${keep({})}`} className="inline-flex h-9 items-center justify-center rounded-lg px-3 text-sm text-ink-2 hover:bg-surface-2">
            Limpar
          </Link>
        ) : !reviewOnly ? (
          <Link href="/transacoes?revisar=1" className="inline-flex h-9 items-center justify-center rounded-lg px-3 text-sm font-medium text-brand hover:bg-surface-2">
            Caixa de revisão
          </Link>
        ) : null}
      </form>

      {rows.length === 0 ? (
        <EmptyState title={reviewOnly ? "Tudo revisado 🎉" : "Nenhuma transação encontrada"}>
          {reviewOnly
            ? "Novas transações sincronizadas aparecem aqui para uma conferência rápida."
            : scope.kind !== "all"
              ? `Nada em ${scope.label} com esses filtros. Troque a visualização na barra lateral para ver outras contas.`
              : "Ajuste os filtros ou sincronize suas contas."}
        </EmptyState>
      ) : (
        <TransactionsTable rows={rows} categories={categories} showAccount={scope.kind !== "account" && !accountId} />
      )}
    </>
  );
}
