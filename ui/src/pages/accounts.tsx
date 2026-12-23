import { Eye } from "lucide-react";
import { AccountNameEditor } from "@/components/app/account-name-editor";
import { AddViaAggregatorButton, BankPicker, ReconnectButton } from "@/components/app/connect-bank-button";
import { AccountVisibilityToggle, DisconnectButton, ManualAccountForm } from "@/components/app/forms";
import { InstitutionLogo } from "@/components/app/institution-logo";
import { ScopeButton } from "@/components/app/scope-button";
import { SyncButton } from "@/components/app/sync-button";
import { Loading } from "@/components/ui/loading";
import { Money } from "@/components/ui/money";
import { Badge, ButtonLink, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { StatusPill } from "@/components/ui/status";
import { useScreen, useShell } from "@/lib/backend";
import { formatDate, formatMoment, plural } from "@/lib/format";
import { accountLabel, type Account, type SyncRun } from "@/lib/types";

const TYPE_LABEL = { BANK: "Conta", CREDIT: "Cartão de crédito", INVESTMENT: "Investimento", CASH: "Dinheiro" } as const;
const STATUS_LABEL: Record<string, string> = {
  UPDATED: "Atualizada",
  UPDATING: "Atualizando",
  LOGIN_ERROR: "Erro de login",
  OUTDATED: "Desatualizada",
  WAITING_USER_INPUT: "Aguardando você",
  WAITING_USER_ACTION: "Aguardando você",
  MERGING: "Processando",
};
const RUN_LABEL: Record<SyncRun["status"], string> = { running: "em andamento", success: "concluída", partial: "parcial", error: "falhou" };
const TRIGGER_LABEL: Record<SyncRun["trigger"], string> = { manual: "manual", connect: "nova conexão", cli: "terminal", mcp: "Claude" };

export function AccountsPage() {
  const { scope, bankConfigured: configured } = useShell();
  const d = useScreen("accounts");
  if (!d) return <Loading />;
  const { connections, manual, netWorth: nw, runs } = d;
  const total = manual.length + connections.reduce((n, c) => n + c.accounts.length, 0);
  // One MeuPluggy item per bank: offer a direct "add another bank" when the aggregator is in use.
  const aggregator = connections.find((c) => c.aggregator)?.connection;

  return (
    <>
      <PageHeader
        title="Contas e instituições"
        subtitle={
          <>
            {plural(connections.length, "instituição conectada", "instituições conectadas")} · {plural(total, "conta", "contas")} · patrimônio líquido{" "}
            <Money cents={nw.netWorthCents} className="font-medium text-ink" /> (ativos <Money cents={nw.assetsCents} /> − cartões <Money cents={nw.liabilitiesCents} />)
          </>
        }
        actions={
          configured ? (
            <>
              {connections.length > 1 ? <SyncButton label="Sincronizar todas" /> : null}
              <BankPicker />
            </>
          ) : null
        }
      />

      <div className="grid grid-cols-1 gap-4">
        {connections.map(({ connection: c, brand, broken, accounts, netCents }) => {
          const key = `conn:${c.id}`;
          return (
            <Card key={c.id} aria-labelledby={`conn-${c.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <InstitutionLogo name={brand.label} imageUrl={brand.imageUrl} color={brand.color} size={40} />
                  <div>
                    <h2 id={`conn-${c.id}`} className="flex flex-wrap items-center gap-2 font-semibold">
                      <AccountNameEditor kind="connection" id={c.id} name={brand.label} originalName={c.connectorName} className="font-semibold" />
                      {brand.via ? <Badge>via {brand.via}</Badge> : null}
                      {c.isSandbox ? <Badge>teste</Badge> : null}
                      {scope.key === key ? <Badge className="bg-brand/10 text-brand">visualizando</Badge> : null}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-ink-2">
                      <StatusPill tone={broken ? "critical" : "good"} label={STATUS_LABEL[c.status] ?? c.status} />
                      {c.lastUpdatedAt ? <span>· atualizada em {formatMoment(c.lastUpdatedAt)}</span> : null}
                      {c.consentExpiresAt ? <span>· consentimento até {formatDate(c.consentExpiresAt)}</span> : null}
                    </div>
                    {c.errorMessage ? <p className="mt-1 text-xs text-critical-ink">{c.errorMessage}</p> : null}
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-ink-2">Saldo líquido</p>
                  <Money cents={netCents} className="text-lg font-semibold" />
                </div>
              </div>

              <AccountList accounts={accounts} currentKey={scope.key} />

              <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
                {accounts.length && scope.key !== key ? (
                  <ScopeButton scopeKey={key} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-brand hover:bg-surface-2">
                    <Eye size={15} aria-hidden /> Ver só {brand.label}
                  </ScopeButton>
                ) : null}
                {configured && !broken ? <SyncButton connectionId={c.id} /> : null}
                {configured ? <ReconnectButton itemId={c.id} name={brand.label} label={broken ? "Reconectar" : "Revisar consentimento"} /> : null}
                <DisconnectButton id={c.id} />
              </div>
            </Card>
          );
        })}

        <Card>
          <CardTitle hint="Dinheiro em espécie, investimentos fora do Open Finance, dados de demonstração">
            <span className="flex items-center gap-2">
              <InstitutionLogo name="Manuais" manual size={24} /> Contas manuais
            </span>
          </CardTitle>
          {manual.length ? (
            <p className="mb-2 text-xs text-ink-2">
              Saldo líquido <Money cents={d.manualNetCents} className="font-medium text-ink" />
            </p>
          ) : null}
          <AccountList accounts={manual} currentKey={scope.key} />
          <div className="mt-4 border-t border-line pt-4">
            <ManualAccountForm />
          </div>
        </Card>

        {configured ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line px-6 py-8 text-center">
            <p className="font-medium">{connections.length ? "Tem conta em outro banco, cartão ou corretora?" : "Conecte sua primeira instituição"}</p>
            <p className="max-w-md text-sm text-ink-2">Cada instituição conectada entra aqui separada. Na barra lateral, em “Visualizando”, você escolhe ver tudo junto, uma instituição ou uma única conta.</p>
            {aggregator ? (
              <p className="max-w-md text-sm text-ink-2">
                Banco que você já tem no <strong>Meu Pluggy</strong> (Inter, C6…)? Use “Adicionar outro banco do {aggregator.connectorName}”: a Pluggy pede uma autorização por banco. Se o banco ainda não está lá, conecte-o primeiro em{" "}
                <a href="https://meu.pluggy.ai" target="_blank" rel="noreferrer" className="text-brand hover:underline">
                  meu.pluggy.ai
                </a>
                .
              </p>
            ) : null}
            <div className="flex flex-wrap justify-center gap-2">
              {aggregator ? <AddViaAggregatorButton connectorId={aggregator.connectorId} connectorName={aggregator.connectorName} /> : null}
              <BankPicker label={connections.length ? "Adicionar outra instituição" : "Conectar instituição"} variant={connections.length ? "secondary" : "primary"} />
            </div>
          </div>
        ) : (
          <EmptyState title="Quer que os lançamentos entrem sozinhos?" action={<ButtonLink href="/configuracoes">Configurar o Open Finance</ButtonLink>}>
            Conecte seus bancos, ou continue importando extratos nas contas manuais.
          </EmptyState>
        )}

        {runs.length ? (
          <Card>
            <CardTitle>Últimas sincronizações</CardTitle>
            <ul className="divide-y divide-line text-sm">
              {runs.map((r) => (
                <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    {formatMoment(r.startedAt)} · {TRIGGER_LABEL[r.trigger]}
                  </span>
                  <span className="text-ink-2">
                    {RUN_LABEL[r.status]} · +{r.transactionsCreated} novas / {r.transactionsUpdated} atualizadas / {r.transactionsRemoved} removidas
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </>
  );
}

function AccountList({ accounts, currentKey }: { accounts: Account[]; currentKey: string }) {
  if (accounts.length === 0) return <p className="mt-3 text-sm text-ink-2">Nenhuma conta.</p>;
  return (
    <ul className="mt-4 divide-y divide-line">
      {accounts.map((account) => {
        const key = `acc:${account.id}`;
        return (
          <li key={account.id} className={`flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm ${account.isHidden ? "opacity-50" : ""}`}>
            <span className="flex flex-col">
              <AccountNameEditor id={account.id} name={accountLabel(account)} originalName={account.name} />
              <span className="text-xs text-ink-2">
                {TYPE_LABEL[account.type]}
                {account.number ? ` · ${account.number}` : ""}
                {account.displayName ? ` · no banco: ${account.name}` : ""}
                {account.isHidden ? " · oculta dos relatórios" : ""}
              </span>
            </span>
            <span className="flex items-center gap-2">
              {account.type === "CREDIT" ? (
                <span className="text-xs text-ink-2">
                  fatura <Money cents={account.balanceCents} className="font-medium text-ink" />
                  {account.creditLimitCents ? (
                    <>
                      {" "}
                      de <Money cents={account.creditLimitCents} />
                    </>
                  ) : null}
                </span>
              ) : (
                <Money cents={account.balanceCents} className="font-medium" />
              )}
              {!account.isHidden && currentKey !== key ? (
                <ScopeButton scopeKey={key} className="inline-flex h-9 items-center rounded-lg px-2 text-ink-2 hover:bg-surface-2 hover:text-ink" title="Ver só esta conta">
                  <Eye size={15} aria-label={`Ver só ${accountLabel(account)}`} />
                </ScopeButton>
              ) : null}
              <AccountVisibilityToggle id={account.id} isHidden={account.isHidden} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
