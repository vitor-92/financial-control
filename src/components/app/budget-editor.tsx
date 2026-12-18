"use client";

import { Pencil } from "lucide-react";
import { useState, type ReactNode } from "react";
import { upsertBudgetAction } from "@/app/actions";
import { Button, inputClass } from "@/components/ui/primitives";
import { fromCents } from "@/core/money";
import { cn } from "@/lib/cn";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

const plain = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * A budget row that can switch to an inline edit form (limit + rollover).
 * `children` is the read-only view rendered by the server page.
 */
export function EditableBudget({
  categoryId, categoryName, amountCents, rollover, children, actions,
}: {
  categoryId: string;
  categoryName: string;
  amountCents: number;
  rollover: boolean;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const { pending, feedback, exec } = useAction();

  if (!editing) {
    return (
      <>
        <div className="min-w-0 flex-1">{children}</div>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="rounded-md p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink"
            title="Editar orçamento"
          >
            <Pencil size={16} aria-hidden />
            <span className="sr-only">Editar orçamento de {categoryName}</span>
          </button>
          {actions}
        </div>
      </>
    );
  }

  return (
    <form
      className="flex min-w-0 flex-1 flex-wrap items-end gap-3"
      action={(fd) => exec(() => upsertBudgetAction(fd), { onSuccess: () => setEditing(false) })}
    >
      <input type="hidden" name="categoryId" value={categoryId} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{categoryName} · limite mensal (R$)</span>
        <input
          name="amount"
          inputMode="decimal"
          defaultValue={plain.format(fromCents(amountCents))}
          className={cn(inputClass, "w-40")}
          required
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
          }}
        />
      </label>
      <label className="flex h-9 items-center gap-2 text-sm">
        <input type="checkbox" name="rollover" defaultChecked={rollover} className="accent-[var(--brand)]" /> Rollover
      </label>
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={pending}>
          Salvar
        </Button>
        <Button type="button" onClick={() => setEditing(false)}>
          Cancelar
        </Button>
        <Feedback feedback={feedback} />
      </div>
    </form>
  );
}
