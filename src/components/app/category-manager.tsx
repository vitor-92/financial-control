"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { createCategoryAction, deleteCategoryAction, updateCategoryAction } from "@/app/actions";
import { Button, Field, inputClass } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

export type GroupOption = { value: string; label: string; kind: string };
export type CategoryRow = { id: string; name: string; group: string; kind: string; color: string; isSystem: boolean; transactionCount: number };

/** Groups a category may move to: system ones keep their kind (receita/despesa/transferência). */
function allowedGroups(row: CategoryRow, groups: GroupOption[]) {
  return row.isSystem ? groups.filter((g) => g.kind === row.kind) : groups;
}

export function CategoryRowEditor({ row, groups }: { row: CategoryRow; groups: GroupOption[] }) {
  const [editing, setEditing] = useState(false);
  const { pending, feedback, exec } = useAction();

  if (!editing) {
    return (
      <div className="flex items-center gap-3 px-4 py-2.5">
        <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: row.color }} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm">
          {row.name}
          {!row.isSystem ? <span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-2">sua</span> : null}
        </span>
        <span className="text-xs text-ink-3 tabular">{row.transactionCount} transações</span>
        <button type="button" onClick={() => setEditing(true)} className="rounded-md p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink" title="Editar categoria">
          <Pencil size={15} aria-hidden />
          <span className="sr-only">Editar {row.name}</span>
        </button>
        {!row.isSystem ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (confirm(`Excluir “${row.name}”? ${row.transactionCount} transações voltam para revisão.`)) exec(() => deleteCategoryAction(row.id));
            }}
            className="rounded-md p-1.5 text-ink-3 hover:bg-surface-2 hover:text-critical-ink"
            title="Excluir categoria"
          >
            <Trash2 size={15} aria-hidden />
            <span className="sr-only">Excluir {row.name}</span>
          </button>
        ) : (
          <span className="w-[30px]" aria-hidden />
        )}
      </div>
    );
  }

  return (
    <form
      className="flex flex-wrap items-end gap-2 bg-surface-2 px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        exec(() => updateCategoryAction(row.id, { name: String(fd.get("name") ?? ""), group: String(fd.get("group") ?? ""), color: String(fd.get("color") ?? "") }), {
          onSuccess: () => setEditing(false),
        });
      }}
    >
      <input type="color" name="color" defaultValue={row.color} aria-label="Cor" className="h-9 w-10 cursor-pointer rounded border border-line bg-surface" />
      <input name="name" defaultValue={row.name} aria-label="Nome" required maxLength={60} autoFocus className={cn(inputClass, "w-56 flex-1")} />
      <select name="group" defaultValue={row.group} aria-label="Grupo" className={cn(inputClass, "w-auto")}>
        {allowedGroups(row, groups).map((g) => (
          <option key={g.value} value={g.value}>
            {g.label}
          </option>
        ))}
      </select>
      <Button type="submit" variant="primary" disabled={pending}>
        Salvar
      </Button>
      <Button type="button" onClick={() => setEditing(false)}>
        Cancelar
      </Button>
      <Feedback feedback={feedback} />
    </form>
  );
}

export function NewCategoryForm({ groups }: { groups: GroupOption[] }) {
  const { pending, feedback, exec } = useAction();
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        exec(() => createCategoryAction(new FormData(form)), { onSuccess: () => form.reset() });
      }}
    >
      <Field label="Nome">
        <input name="name" placeholder="Financiamento do carro" required maxLength={60} className={inputClass} />
      </Field>
      <Field label="Grupo" hint="Define onde entra no 50/30/20 e se conta como gasto, receita ou transferência.">
        <select name="group" defaultValue="essencial" className={inputClass}>
          {groups.map((g) => (
            <option key={g.value} value={g.value}>
              {g.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Cor">
        <input type="color" name="color" defaultValue="#0ea5e9" className="h-9 w-16 cursor-pointer rounded border border-line bg-surface" />
      </Field>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          Criar categoria
        </Button>
        <Feedback feedback={feedback} />
      </div>
    </form>
  );
}
