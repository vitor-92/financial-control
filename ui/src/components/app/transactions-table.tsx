import { CheckCheck, EyeOff, Eye, Wand2 } from "lucide-react";
import { useState } from "react";
import { createRuleAction, markReviewedAction, setTransactionCategoryAction, setExcludedAction } from "@/lib/actions";
import { IconChip } from "@/components/ui/icon";
import { Money } from "@/components/ui/money";
import { Badge, Button, Field, inputClass } from "@/components/ui/primitives";
import { formatDay } from "@/lib/format";
import { call } from "@/lib/backend";
import { cn } from "@/lib/cn";
import type { Category, TransactionRow } from "@/lib/types";
import { Feedback } from "./feedback";
import { InstitutionLogo } from "./institution-logo";
import { useAction } from "./use-action";

/** `showAccount` = false when the page is already scoped to a single account (the line would be noise). */
export function TransactionsTable({ rows, categories, showAccount = true }: { rows: TransactionRow[]; categories: Category[]; showAccount?: boolean }) {
  const { pending, feedback, exec } = useAction();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [ruleFor, setRuleFor] = useState<{ row: TransactionRow; pattern: string } | null>(null);
  const pendingReview = rows.filter((r) => r.tx.needsReview).map((r) => r.tx.id);

  async function startRule(row: TransactionRow) {
    // The suggestion is only a starting point: without it the user types the text.
    const { pattern } = await call<{ pattern: string }>("rule_suggest", { id: row.tx.id }).catch(() => ({ pattern: "" }));
    setRuleFor({ row, pattern });
  }

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          disabled={pending || (selected.size === 0 && pendingReview.length === 0)}
          onClick={() => exec(() => markReviewedAction(selected.size ? [...selected] : pendingReview), () => setSelected(new Set()))}
        >
          <CheckCheck size={16} aria-hidden />
          {selected.size ? `Marcar ${selected.size} como revisadas` : `Marcar todas como revisadas (${pendingReview.length})`}
        </Button>
        <Feedback feedback={feedback} />
      </div>

      <div className="relative overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-2">
            <tr>
              <th className="w-10 px-4 py-3">
                <span className="sr-only">Selecionar</span>
              </th>
              <th className="px-2 py-3 font-medium">Data</th>
              <th className="px-2 py-3 font-medium">Descrição</th>
              <th className="px-2 py-3 font-medium">Categoria</th>
              <th className="px-2 py-3 text-right font-medium">Valor</th>
              <th className="w-24 px-4 py-3">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.tx.id} className={cn(r.tx.isExcluded && "opacity-50", r.tx.needsReview && "bg-brand/5")}>
                <td className="px-4 py-2.5">
                  <input type="checkbox" checked={selected.has(r.tx.id)} onChange={() => toggle(r.tx.id)} aria-label={`Selecionar ${r.tx.description}`} className="accent-[var(--brand)]" />
                </td>
                <td className="whitespace-nowrap px-2 py-2.5 text-ink-2">{formatDay(r.tx.date)}</td>
                <td className="max-w-[320px] px-2 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium" title={r.tx.descriptionRaw ?? undefined}>
                      {r.tx.description}
                    </span>
                    {r.tx.needsReview ? <Badge className="bg-brand/10 text-brand">novo</Badge> : null}
                    {r.tx.status === "PENDING" ? <Badge>pendente</Badge> : null}
                    {r.tx.totalInstallments && r.tx.totalInstallments > 1 ? (
                      <Badge>
                        {r.tx.installmentNumber}/{r.tx.totalInstallments}
                      </Badge>
                    ) : null}
                  </div>
                  {showAccount ? (
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                      <InstitutionLogo name={r.institution?.name ?? "Manual"} imageUrl={r.institution?.imageUrl} color={r.institution?.color} manual={!r.institution} size={14} className="rounded" />
                      {r.institution?.name ? `${r.institution.name} · ` : ""}
                      {r.accountName}
                    </span>
                  ) : null}
                </td>
                <td className="px-2 py-2.5">
                  <div className="flex items-center gap-2">
                    {r.category ? <IconChip name={r.category.icon} color={r.category.color} size={24} /> : null}
                    <select
                      aria-label="Categoria"
                      className="h-8 rounded-md border border-transparent bg-transparent pr-6 text-sm hover:border-line focus:border-brand"
                      value={r.tx.categoryId ?? ""}
                      onChange={(e) => exec(() => setTransactionCategoryAction(r.tx.id, e.target.value))}
                    >
                      <option value="" disabled>
                        Sem categoria
                      </option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </td>
                <td className="px-2 py-2.5 text-right font-medium">
                  <Money cents={r.tx.amountCents} signed colored />
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex justify-end gap-1">
                    <button type="button" className="rounded-md p-1.5 text-ink-2 hover:bg-surface-2" title="Criar regra a partir desta transação" onClick={() => void startRule(r)}>
                      <Wand2 size={16} aria-hidden />
                      <span className="sr-only">Criar regra</span>
                    </button>
                    <button
                      type="button"
                      className="rounded-md p-1.5 text-ink-2 hover:bg-surface-2"
                      title={r.tx.isExcluded ? "Voltar a considerar nos relatórios" : "Ocultar dos relatórios"}
                      onClick={() => exec(() => setExcludedAction(r.tx.id, !r.tx.isExcluded))}
                    >
                      {r.tx.isExcluded ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}
                      <span className="sr-only">{r.tx.isExcluded ? "Incluir" : "Ocultar"}</span>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {ruleFor ? <RuleFromTransaction key={ruleFor.row.tx.id} row={ruleFor.row} pattern={ruleFor.pattern} categories={categories} onClose={() => setRuleFor(null)} /> : null}
    </div>
  );
}

/** "Sempre categorizar assim" — the Monarch-style shortcut from a transaction to a rule. */
function RuleFromTransaction({ row, pattern, categories, onClose }: { row: TransactionRow; pattern: string; categories: Category[]; onClose: () => void }) {
  const { pending, feedback, submit } = useAction();
  return (
    <div role="dialog" aria-modal="true" aria-label="Criar regra" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <form
        className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit(createRuleAction, onClose)}
      >
        <h2 className="mb-1 font-semibold">Criar regra</h2>
        <p className="mb-4 text-sm text-ink-2">Aplicada às transações existentes e a todas as futuras sincronizações.</p>
        <div className="flex flex-col gap-3">
          <Field label="Quando a descrição contém">
            <input name="pattern" defaultValue={pattern} className={inputClass} required />
          </Field>
          <Field label="Categorizar como">
            <select name="setCategoryId" defaultValue={row.tx.categoryId ?? ""} className={inputClass}>
              <option value="">Não mudar</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Renomear para (opcional)">
            <input name="setDescription" placeholder={row.tx.description} className={inputClass} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="setExcluded" className="accent-[var(--brand)]" /> Ocultar dos relatórios
          </label>
          <input type="hidden" name="direction" value={row.tx.amountCents < 0 ? "out" : "in"} />
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <Feedback feedback={feedback} />
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            Criar regra
          </Button>
        </div>
      </form>
    </div>
  );
}
