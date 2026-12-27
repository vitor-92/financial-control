import { Check, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  addContributionAction, archiveGoalAction, createGoalAction, createManualAccountAction, createManualTransactionAction, createRuleAction,
  deleteBudgetAction, deleteRuleAction, disconnectAction, quickBudgetAction,
  reapplyRulesAction, setExpectedIncomeAction, toggleAccountHiddenAction, toggleRuleAction, upsertBudgetAction,
  type ActionResult,
} from "@/lib/actions";
import { ask } from "@/components/ui/ask";
import { Button, Field, inputClass } from "@/components/ui/primitives";
import { formatBRL, formatInput } from "@/lib/format";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

/** Form that runs one action and shows how it went. */
function ActionForm({ action, children, label, className }: { action: (fields: FormData) => Promise<ActionResult>; children: ReactNode; label: string; className?: string }) {
  const { pending, feedback, submit } = useAction();
  return (
    <form className={className ?? "grid grid-cols-1 gap-3"} onSubmit={submit(action)}>
      {children}
      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          <Plus size={16} aria-hidden /> {label}
        </Button>
        <Feedback feedback={feedback} />
      </div>
    </form>
  );
}

type Opt = { id: string; name: string };

export function ManualTransactionForm({ accounts, categories, date }: { accounts: Opt[]; categories: Opt[]; date: string }) {
  return (
    <ActionForm action={createManualTransactionAction} label="Adicionar lançamento" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Field label="Conta">
        <select name="accountId" className={inputClass} required>
          {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
      </Field>
      <Field label="Data">
        <input name="date" type="date" defaultValue={date} className={inputClass} required />
      </Field>
      <Field label="Descrição">
        <input name="description" maxLength={200} className={inputClass} required />
      </Field>
      <Field label="Tipo">
        <select name="direction" className={inputClass}>
          <option value="out">Saída</option>
          <option value="in">Entrada</option>
        </select>
      </Field>
      <Field label="Valor (R$)">
        <input name="amount" inputMode="decimal" className={inputClass} required />
      </Field>
      <Field label="Categoria">
        <select name="categoryId" className={inputClass}>
          <option value="">Sem categoria</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
      </Field>
    </ActionForm>
  );
}

export function BudgetForm({ categories }: { categories: Opt[] }) {
  if (categories.length === 0) {
    return <p className="text-sm text-ink-2">Todas as categorias de despesa já têm orçamento. Use o lápis ao lado de cada uma para ajustar o limite.</p>;
  }
  return (
    <ActionForm action={upsertBudgetAction} label="Salvar orçamento">
      <Field label="Categoria">
        <select name="categoryId" className={inputClass} required>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Limite mensal (R$)">
        <input name="amount" inputMode="decimal" placeholder="800,00" className={inputClass} required />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="rollover" className="accent-[var(--brand)]" /> Acumular saldo entre meses (rollover)
      </label>
    </ActionForm>
  );
}

/** One-click budget from a suggestion; stays disabled as "Adicionado" until the list refreshes. */
export function QuickBudgetButton({ categoryId, amountCents }: { categoryId: string; amountCents: number }) {
  const { pending, exec } = useAction();
  const [added, setAdded] = useState(false);
  if (added) {
    return (
      <Button disabled aria-label="Orçamento adicionado">
        <Check size={14} aria-hidden /> Adicionado
      </Button>
    );
  }
  return (
    <Button disabled={pending} onClick={() => exec(() => quickBudgetAction(categoryId, amountCents), () => setAdded(true))}>
      <Plus size={14} aria-hidden /> {formatBRL(amountCents)}
    </Button>
  );
}

export function DeleteButton({ kind, id, label = "Remover" }: { kind: "budget" | "rule" | "archiveGoal"; id: string; label?: string }) {
  const { pending, exec } = useAction();
  const fn = { budget: deleteBudgetAction, rule: deleteRuleAction, archiveGoal: archiveGoalAction }[kind];
  return (
    <button
      type="button"
      disabled={pending}
      className="rounded-md p-1.5 text-ink-3 hover:bg-surface-2 hover:text-critical-ink"
      title={label}
      onClick={async () => {
        const goal = kind === "archiveGoal";
        if (await ask(goal ? "Arquivar esta meta? Ela sai da lista junto com o histórico de aportes." : `${label}?`, goal ? "Arquivar" : "Remover")) exec(() => fn(id));
      }}
    >
      <Trash2 size={16} aria-hidden />
      <span className="sr-only">{label}</span>
    </button>
  );
}

const GOAL_ICONS = [
  ["target", "Objetivo"],
  ["shield", "Reserva"],
  ["plane", "Viagem"],
  ["house", "Casa"],
  ["car", "Carro"],
  ["graduation-cap", "Estudos"],
  ["laptop", "Tecnologia"],
  ["gift", "Presente"],
] as const;
const GOAL_COLORS = ["#10b981", "#0ea5e9", "#f97316", "#a855f7", "#ec4899", "#f59e0b"];

export function GoalForm({ accounts }: { accounts: Opt[] }) {
  return (
    <ActionForm action={createGoalAction} label="Criar meta" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Nome">
        <input name="name" placeholder="Reserva de emergência" className={inputClass} required />
      </Field>
      <Field label="Valor alvo (R$)">
        <input name="target" inputMode="decimal" placeholder="30.000,00" className={inputClass} required />
      </Field>
      <Field label="Data alvo (opcional)">
        <input name="targetDate" type="date" className={inputClass} />
      </Field>
      <Field label="Já guardado (R$)" hint="Ignorado se vincular a uma conta">
        <input name="initial" inputMode="decimal" placeholder="0,00" className={inputClass} />
      </Field>
      <Field label="Vincular a uma conta (opcional)" hint="O progresso passa a seguir o saldo da conta">
        <select name="linkedAccountId" className={inputClass} defaultValue="">
          <option value="">Aportes manuais</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ícone">
          <select name="icon" className={inputClass}>
            {GOAL_ICONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Cor">
          <select name="color" className={inputClass}>
            {GOAL_COLORS.map((c, i) => (
              <option key={c} value={c}>
                Cor {i + 1}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </ActionForm>
  );
}

export function ContributionForm({ goalId }: { goalId: string }) {
  const { pending, feedback, submit } = useAction();
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={submit(addContributionAction)}>
      <input type="hidden" name="goalId" value={goalId} />
      <input name="amount" inputMode="decimal" placeholder="Valor" aria-label="Valor do aporte" className={`${inputClass} w-28`} required />
      <label className="flex items-center gap-1 text-xs text-ink-2">
        <input type="checkbox" name="withdraw" className="accent-[var(--brand)]" /> retirada
      </label>
      <Button type="submit" disabled={pending}>
        Registrar
      </Button>
      <Feedback feedback={feedback} />
    </form>
  );
}

export function RuleForm({ categories }: { categories: Opt[] }) {
  return (
    <ActionForm action={createRuleAction} label="Criar regra" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Nome">
        <input name="name" placeholder="Uber é transporte" className={inputClass} />
      </Field>
      <div className="grid grid-cols-[auto_1fr] gap-2">
        <Field label="Tipo">
          <select name="matchType" className={inputClass}>
            <option value="contains">contém</option>
            <option value="starts_with">começa com</option>
            <option value="equals">igual a</option>
            <option value="regex">regex</option>
          </select>
        </Field>
        <Field label="Texto">
          <input name="pattern" placeholder="uber" className={inputClass} required />
        </Field>
      </div>
      <Field label="Direção">
        <select name="direction" className={inputClass}>
          <option value="any">Entradas e saídas</option>
          <option value="out">Só saídas</option>
          <option value="in">Só entradas</option>
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Valor mín. (R$)">
          <input name="minAmount" inputMode="decimal" className={inputClass} />
        </Field>
        <Field label="Valor máx. (R$)">
          <input name="maxAmount" inputMode="decimal" className={inputClass} />
        </Field>
      </div>
      <Field label="Categorizar como">
        <select name="setCategoryId" className={inputClass} defaultValue="">
          <option value="">(não alterar)</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Renomear para">
        <input name="setDescription" className={inputClass} />
      </Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="setExcluded" className="accent-[var(--brand)]" /> Ocultar dos relatórios (ex.: transferência entre contas próprias)
      </label>
    </ActionForm>
  );
}

export function RuleToggle({ id, enabled }: { id: string; enabled: boolean }) {
  const { pending, exec } = useAction();
  return (
    <label className="inline-flex items-center gap-2 text-xs text-ink-2">
      <input type="checkbox" checked={enabled} disabled={pending} onChange={(e) => exec(() => toggleRuleAction(id, e.target.checked))} className="accent-[var(--brand)]" />
      {enabled ? "ativa" : "pausada"}
    </label>
  );
}

export function ReapplyRulesButton() {
  const { pending, feedback, exec } = useAction();
  return (
    <div className="flex items-center gap-3">
      <Feedback feedback={feedback} />
      <Button disabled={pending} onClick={() => exec(reapplyRulesAction)}>
        Reaplicar regras
      </Button>
    </div>
  );
}

export function ManualAccountForm() {
  return (
    <ActionForm action={createManualAccountAction} label="Adicionar conta" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Field label="Nome">
        <input name="name" placeholder="Carteira" className={inputClass} required />
      </Field>
      <Field label="Tipo">
        <select name="type" className={inputClass}>
          <option value="CASH">Dinheiro</option>
          <option value="BANK">Conta bancária</option>
          <option value="INVESTMENT">Investimento</option>
          <option value="CREDIT">Cartão de crédito</option>
        </select>
      </Field>
      <Field label="Saldo (R$)">
        <input name="balance" inputMode="decimal" placeholder="0,00" className={inputClass} />
      </Field>
    </ActionForm>
  );
}

export function AccountVisibilityToggle({ id, isHidden }: { id: string; isHidden: boolean }) {
  const { pending, exec } = useAction();
  return (
    <Button variant="ghost" disabled={pending} onClick={() => exec(() => toggleAccountHiddenAction(id, !isHidden))}>
      {isHidden ? "Mostrar" : "Ocultar"}
    </Button>
  );
}

export function DisconnectButton({ id }: { id: string }) {
  const { pending, feedback, exec } = useAction();
  return (
    <div className="flex items-center gap-2">
      <Feedback feedback={feedback} />
      <Button
        variant="danger"
        disabled={pending}
        onClick={async () => {
          if (await ask("Desconectar este banco? As transações importadas serão removidas deste computador.", "Desconectar")) exec(() => disconnectAction(id));
        }}
      >
        Desconectar
      </Button>
    </div>
  );
}

export function ExpectedIncomeForm({ currentCents }: { currentCents: number }) {
  const { pending, feedback, submit } = useAction();
  return (
    // Remounted when the saved value changes, so the field shows it.
    <form key={currentCents} className="flex flex-wrap items-end gap-2" onSubmit={submit(setExpectedIncomeAction)}>
      <Field label="Renda mensal esperada (R$)" hint="Vazio = média dos últimos 3 meses">
        <input name="income" inputMode="decimal" defaultValue={currentCents ? formatInput(currentCents) : ""} className={`${inputClass} w-44`} />
      </Field>
      <Button type="submit" disabled={pending}>
        Salvar
      </Button>
      <Feedback feedback={feedback} />
    </form>
  );
}
