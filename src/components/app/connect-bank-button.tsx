"use client";

import { Check, ExternalLink, Link2, Loader2, RefreshCw, Search, Sparkles, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { Badge, Button, inputClass } from "@/components/ui/primitives";
import { groupBanks, isMeuPluggy, matchesQuery, type BankOption } from "@/integrations/pluggy/connectors";
import { cn } from "@/lib/cn";
import { InstitutionLogo } from "./institution-logo";

// The widget touches `window`; load it only in the browser.
const PluggyConnect = dynamic(() => import("react-pluggy-connect").then((m) => m.PluggyConnect), { ssr: false });

/**
 * Flow (credentials never touch this app):
 *   1. user picks the institution in OUR picker (searchable, grouped, shows what is already connected)
 *   2. backend mints a 30-min connect token
 *   3. Pluggy's widget opens directly on that institution's login/consent (selectedConnectorId)
 *   4. onSuccess we import the new Item immediately; the user can repeat for as many banks as they want
 */
type WidgetTarget = { kind: "new"; bank: BankOption | null } | { kind: "update"; itemId: string; name: string };

function useConnectFlow(includeSandbox: boolean) {
  const [token, setToken] = useState<string | null>(null);
  const [target, setTarget] = useState<WidgetTarget | null>(null);
  const [status, setStatus] = useState<{ busy: boolean; text: string } | null>(null);
  const router = useRouter();

  async function start(t: WidgetTarget) {
    setTarget(t);
    setStatus({ busy: true, text: "Abrindo conexão segura…" });
    const aggregator = t.kind === "new" && t.bank ? isMeuPluggy(t.bank) : false;
    const res = await fetch("/api/pluggy/connect-token", { method: "POST", body: JSON.stringify({ itemId: t.kind === "update" ? t.itemId : undefined, aggregator }) });
    const json = (await res.json().catch(() => ({}))) as { accessToken?: string; error?: string };
    if (!res.ok || !json.accessToken) {
      setStatus({ busy: false, text: json.error ?? "Não foi possível abrir a conexão" });
      return;
    }
    setStatus(null);
    setToken(json.accessToken);
  }

  async function onSuccess({ item }: { item: { id: string } }) {
    setToken(null);
    const name = target?.kind === "update" ? target.name : (target?.bank?.name ?? "instituição");
    setStatus({ busy: true, text: `Importando dados de ${name}…` });
    const res = await fetch("/api/pluggy/items", { method: "POST", body: JSON.stringify({ itemId: item.id }) });
    setStatus({ busy: false, text: res.ok ? `${name} conectado ✔` : "Conectado, mas a importação falhou — use Sincronizar." });
    router.refresh();
  }

  const widget = token ? (
    <PluggyConnect
      connectToken={token}
      includeSandbox={includeSandbox}
      updateItem={target?.kind === "update" ? target.itemId : undefined}
      selectedConnectorId={target?.kind === "new" && target.bank ? target.bank.id : undefined}
      connectorIds={target?.kind === "new" && target.bank ? [target.bank.id] : undefined}
      language="pt"
      countries={["BR"]}
      onSuccess={onSuccess}
      onError={(e) => setStatus({ busy: false, text: `Erro: ${e.message}` })}
      onClose={() => setToken(null)}
    />
  ) : null;

  return { start, status, widget };
}

function StatusText({ status }: { status: { busy: boolean; text: string } | null }) {
  if (!status) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-ink-2" role="status">
      {status.busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
      {status.text}
    </span>
  );
}

/** Reconnect / refresh consent of an existing connection (Pluggy "update mode"). */
export function ReconnectButton({ includeSandbox, itemId, name, label }: { includeSandbox: boolean; itemId: string; name: string; label: string }) {
  const { start, status, widget } = useConnectFlow(includeSandbox);
  return (
    <span className="flex items-center gap-2">
      <StatusText status={status} />
      <Button variant="secondary" onClick={() => start({ kind: "update", itemId, name })} disabled={status?.busy}>
        <RefreshCw size={15} aria-hidden /> {label}
      </Button>
      {widget}
    </span>
  );
}

/**
 * Shortcut for aggregators: opens the widget straight on MeuPluggy to authorize ONE more bank
 * (Pluggy requires one authorization — one item — per bank behind MeuPluggy).
 */
export function AddViaAggregatorButton({ includeSandbox, connectorId, connectorName }: { includeSandbox: boolean; connectorId: number; connectorName: string }) {
  const { start, status, widget } = useConnectFlow(includeSandbox);
  const bank: BankOption = { id: connectorId, name: connectorName, imageUrl: null, primaryColor: null, type: "PERSONAL_BANK", isOpenFinance: false, isSandbox: false, oauth: true, health: "ONLINE", isBeta: false };
  return (
    <span className="flex items-center gap-2">
      <StatusText status={status} />
      <Button variant="secondary" onClick={() => start({ kind: "new", bank })} disabled={status?.busy}>
        <Link2 size={15} aria-hidden /> Adicionar outro banco do {connectorName}
      </Button>
      {widget}
    </span>
  );
}

type Catalog = { banks: BankOption[]; connected: Array<{ connectorId: number; name: string }> };

/** "Conectar instituição": asks WHICH institution first, then opens Pluggy on it. Can be used any number of times. */
export function BankPicker({ includeSandbox, label = "Conectar instituição", variant = "primary" }: { includeSandbox: boolean; label?: string; variant?: "primary" | "secondary" }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const { start, status, widget } = useConnectFlow(includeSandbox);

  async function open() {
    setQuery("");
    dialog.current?.showModal();
    setError(null);
    const res = await fetch("/api/pluggy/connectors");
    const json = (await res.json().catch(() => ({}))) as Partial<Catalog> & { error?: string };
    if (!res.ok || !json.banks) setError(json.error ?? "Não foi possível carregar as instituições.");
    else setCatalog({ banks: json.banks, connected: json.connected ?? [] });
  }

  function choose(bank: BankOption | null) {
    dialog.current?.close();
    void start({ kind: "new", bank });
  }

  return (
    <>
      <span className="flex items-center gap-2">
        <StatusText status={status} />
        <Button variant={variant} onClick={open} disabled={status?.busy}>
          <Link2 size={16} aria-hidden /> {label}
        </Button>
      </span>
      {widget}

      <dialog
        ref={dialog}
        aria-labelledby="bank-picker-title"
        className="m-auto w-[min(720px,calc(100vw-2rem))] rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/40"
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close(); // click on backdrop
        }}
      >
        <div className="flex max-h-[min(80dvh,760px)] flex-col">
          <header className="flex items-start justify-between gap-3 border-b border-line p-5">
            <div>
              <h2 id="bank-picker-title" className="text-lg font-semibold">
                Qual instituição você quer conectar?
              </h2>
              <p className="mt-0.5 text-sm text-ink-2">Conecte quantas quiser — cada uma vira um grupo de contas que você pode ver separado ou junto.</p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} className="rounded-lg p-1.5 text-ink-2 hover:bg-surface-2" aria-label="Fechar">
              <X size={18} />
            </button>
          </header>

          <div className="border-b border-line p-4">
            <label className="relative block">
              <span className="sr-only">Buscar instituição</span>
              <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" aria-hidden />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar banco, carteira ou corretora…" className={cn(inputClass, "pl-9")} autoFocus />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {error ? <p className="text-sm text-critical-ink">{error}</p> : null}
            {!catalog && !error ? (
              <p className="flex items-center gap-2 text-sm text-ink-2">
                <Loader2 size={14} className="animate-spin" aria-hidden /> Carregando instituições…
              </p>
            ) : null}
            {catalog ? <BankList catalog={catalog} query={query} onChoose={choose} /> : null}
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 text-xs text-ink-2">
            <span>Login e consentimento acontecem na Pluggy/no seu banco — este app nunca vê sua senha.</span>
            <button type="button" className="inline-flex items-center gap-1 font-medium text-brand hover:underline" onClick={() => choose(null)}>
              Não achou? Abrir lista completa da Pluggy <ExternalLink size={12} aria-hidden />
            </button>
          </footer>
        </div>
      </dialog>
    </>
  );
}

function BankList({ catalog, query, onChoose }: { catalog: Catalog; query: string; onChoose: (b: BankOption) => void }) {
  const connectedIds = useMemo(() => new Set(catalog.connected.map((c) => c.connectorId)), [catalog]);
  const groups = useMemo(() => groupBanks(catalog.banks.filter((b) => matchesQuery(b, query))), [catalog, query]);
  const onlyTestAndAggregator = catalog.banks.every((b) => b.isSandbox || isMeuPluggy(b));

  if (groups.length === 0) return <p className="text-sm text-ink-2">Nenhuma instituição encontrada para “{query}”.</p>;

  return (
    <div className="flex flex-col gap-5">
      {onlyTestAndAggregator && query === "" ? (
        <p className="rounded-xl bg-surface-2 p-3 text-xs text-ink-2">
          Sua aplicação Pluggy ainda não tem bancos diretos liberados (plano de teste). Use o <strong>MeuPluggy</strong> para trazer seus bancos reais de graça, ou as{" "}
          <strong>instituições de teste</strong> (usuário <code>user-ok</code>, senha <code>password-ok</code>, código <code>123456</code>) para experimentar.
        </p>
      ) : null}
      {groups.map((g) => (
        <section key={g.section} aria-labelledby={`sec-${g.section}`}>
          <h3 id={`sec-${g.section}`} className="mb-2 text-xs font-semibold tracking-wide text-ink-2 uppercase">
            {g.label}
          </h3>
          <ul className={cn("grid gap-2", g.section === "recomendado" ? "grid-cols-1" : "sm:grid-cols-2")}>
            {g.banks.map((b) => {
              const offline = b.health === "OFFLINE";
              const already = connectedIds.has(b.id);
              return (
                <li key={b.id}>
                  <button
                    type="button"
                    disabled={offline}
                    onClick={() => onChoose(b)}
                    className="flex w-full items-center gap-3 rounded-xl border border-line p-3 text-left transition hover:border-brand hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <InstitutionLogo name={b.name} imageUrl={b.imageUrl} color={b.primaryColor} size={36} loadImage />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{b.name}</span>
                      <span className="mt-0.5 flex flex-wrap gap-1">
                        {isMeuPluggy(b) ? (
                          <span className="inline-flex items-center gap-1 text-xs text-ink-2">
                            <Sparkles size={12} aria-hidden /> Seus bancos reais via Open Finance, num só lugar — grátis
                          </span>
                        ) : null}
                        {b.isOpenFinance ? <Badge>Open Finance</Badge> : null}
                        {b.isBeta ? <Badge>beta</Badge> : null}
                        {b.health === "UNSTABLE" ? <Badge className="text-critical-ink">instável</Badge> : null}
                        {offline ? <Badge className="text-critical-ink">fora do ar</Badge> : null}
                      </span>
                    </span>
                    {already ? (
                      <span className="inline-flex items-center gap-1 text-xs text-good-ink">
                        <Check size={14} aria-hidden /> conectado
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          {g.section === "recomendado" ? <MeuPluggySetup /> : null}
        </section>
      ))}
    </div>
  );
}

/**
 * MeuPluggy only works after a one-time setup on Pluggy's side; without it the widget answers
 * "conector 200 não está disponível". Spelled out here so the user is never stuck on that error.
 */
function MeuPluggySetup() {
  return (
    <details className="mt-2 rounded-xl border border-line px-3 py-2 text-xs text-ink-2">
      <summary className="cursor-pointer font-medium text-ink">Primeira vez com o MeuPluggy? Faça isto antes (uma vez só)</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          Crie sua conta em{" "}
          <a href="https://meu.pluggy.ai" target="_blank" rel="noreferrer" className="text-brand hover:underline">
            meu.pluggy.ai
          </a>{" "}
          e conecte lá seus bancos (cada banco é autorizado separadamente).
        </li>
        <li>
          No{" "}
          <a href="https://dashboard.pluggy.ai" target="_blank" rel="noreferrer" className="text-brand hover:underline">
            Dashboard da Pluggy
          </a>
          , entre com a <strong>mesma conta</strong> e ative o MeuPluggy em <strong>Customização → Conectores</strong> (aba Conectores Diretos, grupo Pessoal).
        </li>
        <li>Volte aqui, escolha MeuPluggy, selecione <strong>um</strong> banco e autorize. Para cada outro banco (Inter, C6…), repita: a Pluggy pede uma autorização por banco, e cada um vira uma instituição separada neste app.</li>
      </ol>
      <p className="mt-2">Se o widget disser “conector 200 não está disponível”, o passo 2 ainda não foi feito. Uso pessoal: até 5 conexões; o Meu Pluggy atualiza os dados a cada 24 h.</p>
    </details>
  );
}
