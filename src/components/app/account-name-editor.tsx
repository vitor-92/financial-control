"use client";

import { Pencil } from "lucide-react";
import { useState } from "react";
import { renameAccountAction } from "@/app/actions";
import { inputClass } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { useAction } from "./use-action";

/**
 * Inline rename — with several banks, "Conta Corrente" ×3 is unreadable; a nickname
 * ("Nubank PF", "Itaú salário") shows up everywhere: switcher, tables, filters, MCP.
 * Empty name restores the bank's original name.
 */
export function AccountNameEditor({ id, name, originalName }: { id: string; name: string; originalName: string }) {
  const [editing, setEditing] = useState(false);
  const { pending, exec } = useAction();

  if (!editing) {
    return (
      <span className="group inline-flex items-center gap-1.5">
        <span className="font-medium">{name}</span>
        <button type="button" onClick={() => setEditing(true)} className="rounded p-0.5 text-ink-3 hover:text-ink" aria-label={`Renomear ${name}`}>
          <Pencil size={13} />
        </button>
      </span>
    );
  }

  return (
    <form
      className="inline-flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const value = String(new FormData(e.currentTarget).get("name") ?? "");
        exec(() => renameAccountAction(id, value), { onSuccess: () => setEditing(false) });
      }}
    >
      <input
        name="name"
        defaultValue={name === originalName ? "" : name}
        placeholder={originalName}
        aria-label="Apelido da conta"
        className={cn(inputClass, "h-8 w-48")}
        autoFocus
        maxLength={80}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
        }}
      />
      <button type="submit" disabled={pending} className="text-xs font-medium text-brand">
        Salvar
      </button>
      <button type="button" onClick={() => setEditing(false)} className="text-xs text-ink-2">
        Cancelar
      </button>
    </form>
  );
}
