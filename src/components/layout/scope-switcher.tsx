"use client";

import { Check, ChevronsUpDown, CreditCard, Landmark, Layers, LineChart, Loader2, Wallet } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { setScopeAction } from "@/app/actions";
import { InstitutionLogo } from "@/components/app/institution-logo";
import { Money } from "@/components/ui/money";
import type { Account } from "@/db/schema";
import { cn } from "@/lib/cn";
import type { AccountScope, ScopeTree, ScopeTreeAccount } from "@/server/scope";

const TYPE_ICON = { BANK: Landmark, CREDIT: CreditCard, INVESTMENT: LineChart, CASH: Wallet } satisfies Record<Account["type"], unknown>;

/**
 * "Visualizando": choose one account, one institution, or everything together.
 * The choice is stored in a cookie by a server action, so every page (and reload) honours it.
 */
export function ScopeSwitcher({ tree, current }: { tree: ScopeTree; current: AccountScope }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function pick(key: string) {
    setOpen(false);
    if (key === current.key) return;
    startTransition(async () => {
      await setScopeAction(key);
    });
  }

  if (tree.totalAccounts === 0) return null;

  return (
    <div ref={root} className="relative">
      <span id="scope-label" className="mb-1 block px-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
        Visualizando
      </span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby="scope-label scope-current"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2.5 rounded-xl border border-line bg-surface px-2.5 py-2 text-left transition hover:bg-surface-2"
      >
        <ScopeMark scope={current} />
        <span id="scope-current" className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{current.label}</span>
          <span className="block truncate text-xs text-ink-2">{current.detail}</span>
        </span>
        {pending ? <Loader2 size={15} className="animate-spin text-ink-3" aria-label="Aplicando" /> : <ChevronsUpDown size={15} className="text-ink-3" aria-hidden />}
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label="Escolha as contas que as telas mostram"
          className="absolute top-full right-0 left-0 z-30 mt-1 max-h-[70dvh] min-w-64 overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-xl"
        >
          <Option selected={current.key === "all"} onSelect={() => pick("all")}>
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand text-white" aria-hidden>
              <Layers size={15} />
            </span>
            <Label title="Todas as contas" detail={`${tree.totalAccounts} ${tree.totalAccounts === 1 ? "conta" : "contas"} juntas`} />
          </Option>

          {tree.institutions.map((inst) => (
            <div key={inst.key} className="mt-1.5 border-t border-line pt-1.5" role="group" aria-label={inst.brand.label}>
              <Option selected={current.key === inst.key} onSelect={() => pick(inst.key)}>
                <InstitutionLogo name={inst.brand.label} imageUrl={inst.brand.imageUrl} color={inst.brand.color} />
                <Label
                  title={inst.brand.label}
                  detail={`Tudo de ${inst.brand.label} · ${inst.accounts.length} ${inst.accounts.length === 1 ? "conta" : "contas"}${inst.brand.via ? ` · via ${inst.brand.via}` : ""}`}
                />
              </Option>
              {inst.accounts.map((a) => (
                <AccountOption key={a.key} account={a} selected={current.key === a.key} onSelect={() => pick(a.key)} />
              ))}
            </div>
          ))}

          {tree.manual.length ? (
            <div className="mt-1.5 border-t border-line pt-1.5" role="group" aria-label="Contas manuais">
              <Option selected={current.key === "manual"} onSelect={() => pick("manual")}>
                <InstitutionLogo name="Manuais" manual />
                <Label title="Contas manuais" detail={`${tree.manual.length} ${tree.manual.length === 1 ? "conta" : "contas"} fora do Open Finance`} />
              </Option>
              {tree.manual.map((a) => (
                <AccountOption key={a.key} account={a} selected={current.key === a.key} onSelect={() => pick(a.key)} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ScopeMark({ scope }: { scope: AccountScope }) {
  if (scope.kind === "all")
    return (
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand text-white" aria-hidden>
        <Layers size={15} />
      </span>
    );
  return <InstitutionLogo name={scope.kind === "account" ? scope.detail : scope.label} imageUrl={scope.imageUrl} color={scope.color} manual={scope.kind === "manual" || (scope.kind === "account" && !scope.imageUrl && !scope.color)} />;
}

function Option({ selected, onSelect, children, nested = false }: { selected: boolean; onSelect: () => void; children: React.ReactNode; nested?: boolean }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-surface-2", nested && "pl-6", selected && "bg-surface-2")}
    >
      {children}
      {selected ? <Check size={15} className="shrink-0 text-brand" aria-hidden /> : null}
    </button>
  );
}

function Label({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium">{title}</span>
      <span className="block truncate text-xs text-ink-2">{detail}</span>
    </span>
  );
}

function AccountOption({ account, selected, onSelect }: { account: ScopeTreeAccount; selected: boolean; onSelect: () => void }) {
  const Icon = TYPE_ICON[account.type];
  return (
    <Option selected={selected} onSelect={onSelect} nested>
      <Icon size={15} className="shrink-0 text-ink-3" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-sm">
        {account.label}
        {account.number ? <span className="text-xs text-ink-3"> · {account.number.slice(-4)}</span> : null}
      </span>
      <Money cents={account.type === "CREDIT" ? -account.balanceCents : account.balanceCents} className="shrink-0 text-xs text-ink-2" />
    </Option>
  );
}
