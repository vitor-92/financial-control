"use client";

import { Check, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { applyCategorizationAction, interpretCategorizationAction } from "@/app/actions";
import { Button, Card, inputClass } from "@/components/ui/primitives";
import { Money } from "@/components/ui/money";
import type { CategorizationPlan } from "@/server/categorization-assistant";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

const EXAMPLES = [
  "Todas as saídas de R$ 2.600 são financiamento",
  "“Pagamento de fatura” é pagamento de fatura do cartão",
  "Pix para Fulano vai para uma categoria nova Aluguel, em essenciais",
];

/**
 * Natural-language bulk recategorization. Two steps, always: the model proposes,
 * the user sees exactly which transactions change, and only then anything is written.
 */
export function CategorizationAssistant({ enabled }: { enabled: boolean }) {
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<CategorizationPlan | null>(null);
  const [applyToFuture, setApplyToFuture] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [interpreting, startInterpret] = useTransition();
  const { pending: applying, feedback, exec } = useAction();

  function interpret(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPlan(null);
    startInterpret(async () => {
      const r = await interpretCategorizationAction(text);
      if (r.ok) {
        setPlan(r.plan);
        setApplyToFuture(r.plan.command.applyToFuture);
      } else setError(r.error);
    });
  }

  function apply() {
    if (!plan) return;
    exec(() => applyCategorizationAction({ ...plan.command, applyToFuture: applyToFuture && plan.command.applyToFuture }), {
      onSuccess: () => {
        setPlan(null);
        setText("");
      },
    });
  }

  return (
    <Card className="mb-4">
      <form onSubmit={interpret} className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor="assistant-input" className="flex shrink-0 items-center gap-2 text-sm font-semibold">
          <Sparkles size={16} className="text-brand" aria-hidden /> Categorizar com IA
        </label>
        <input
          id="assistant-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={enabled ? `Ex.: ${EXAMPLES[0]}` : "Defina ANTHROPIC_API_KEY no .env para ativar"}
          disabled={!enabled || interpreting}
          maxLength={400}
          className={inputClass}
        />
        <Button type="submit" variant="primary" disabled={!enabled || interpreting || text.trim().length < 5}>
          {interpreting ? "Interpretando…" : "Ver o que muda"}
        </Button>
      </form>
      <p className="mt-2 text-xs text-ink-3">
        Só o texto que você digita e a lista de categorias vão para o Claude — nenhuma transação sai da sua máquina. Nada muda antes da sua confirmação.{" "}
        <Link href="/categorias" className="text-brand">
          Gerenciar categorias
        </Link>
      </p>

      {error ? (
        <p role="alert" className="mt-3 text-sm text-critical-ink">
          {error}
        </p>
      ) : null}
      <div className="mt-2">
        <Feedback feedback={feedback} />
      </div>

      {plan ? (
        <div className="mt-4 rounded-xl border border-line bg-surface-2 p-4">
          <p className="font-medium">{plan.command.summary}</p>
          {plan.preview.total === 0 ? (
            <p className="mt-1 text-sm text-ink-2">Nenhuma transação atual corresponde a esse filtro.{plan.command.applyToFuture ? " A regra ainda pode valer para as próximas." : ""}</p>
          ) : (
            <p className="mt-1 text-sm text-ink-2">
              <strong className="text-ink">{plan.preview.total}</strong> transações (<Money cents={plan.preview.volumeCents} />) vão para{" "}
              <strong className="text-ink">{plan.preview.targetName}</strong>
              {plan.preview.targetIsNew ? " (categoria nova)" : ""}.
              {plan.preview.manuallyCategorized > 0 ? ` ${plan.preview.manuallyCategorized} delas você tinha categorizado à mão e também mudam.` : ""}
            </p>
          )}

          {plan.preview.sample.length ? (
            <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface text-sm">
              {plan.preview.sample.map((tx) => (
                <li key={tx.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate">{tx.description}</span>
                    <span className="text-xs text-ink-3">
                      {tx.date.split("-").reverse().join("/")} · hoje em {tx.categoryName ?? "sem categoria"}
                    </span>
                  </span>
                  <Money cents={tx.amountCents} signed colored />
                </li>
              ))}
              {plan.preview.total > plan.preview.sample.length ? <li className="px-3 py-2 text-xs text-ink-3">…e mais {plan.preview.total - plan.preview.sample.length}</li> : null}
            </ul>
          ) : null}

          <label className="mt-3 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={applyToFuture && plan.command.applyToFuture}
              disabled={!plan.command.applyToFuture}
              onChange={(e) => setApplyToFuture(e.target.checked)}
              className="accent-[var(--brand)]"
            />
            {plan.command.applyToFuture ? "Criar regra para as próximas transações (aplicada a cada sincronização)" : "Esse filtro depende da categoria atual, então não vira regra para as próximas"}
          </label>

          <div className="mt-3 flex gap-2">
            <Button variant="primary" onClick={apply} disabled={applying || (plan.preview.total === 0 && !(applyToFuture && plan.command.applyToFuture))}>
              <Check size={16} aria-hidden /> {applying ? "Aplicando…" : "Confirmar"}
            </Button>
            <Button onClick={() => setPlan(null)} disabled={applying}>
              <X size={16} aria-hidden /> Cancelar
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
