import { CircleCheck, OctagonAlert, TriangleAlert } from "lucide-react";
import type { BudgetHealth } from "@/core/budgets";
import type { GoalHealth } from "@/core/goals";
import { cn } from "@/lib/cn";

type Tone = "good" | "warning" | "critical" | "neutral";

const TONES: Record<Tone, { bar: string; text: string; Icon: typeof CircleCheck | null }> = {
  good: { bar: "bg-good", text: "text-good-ink", Icon: CircleCheck },
  warning: { bar: "bg-warning", text: "text-ink", Icon: TriangleAlert },
  critical: { bar: "bg-critical", text: "text-critical-ink", Icon: OctagonAlert },
  neutral: { bar: "bg-brand", text: "text-ink-2", Icon: null },
};

export const budgetTone = (h: BudgetHealth): Tone => (h === "ok" ? "good" : h === "atencao" ? "warning" : "critical");
export const BUDGET_LABEL: Record<BudgetHealth, string> = { ok: "No ritmo", atencao: "Atenção", estourado: "Estourado" };

export const goalTone = (h: GoalHealth): Tone =>
  h === "concluida" || h === "no-ritmo" ? "good" : h === "atrasada" ? "warning" : "neutral";
export const GOAL_LABEL: Record<GoalHealth, string> = {
  concluida: "Concluída",
  "no-ritmo": "No ritmo",
  atrasada: "Abaixo do ritmo",
  "sem-prazo": "Sem prazo",
  "sem-aportes": "Sem aportes recentes",
};

/** Status = color + icon + label, never color alone. */
export function StatusPill({ tone, label }: { tone: Tone; label: string }) {
  const t = TONES[tone];
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", t.text)}>
      {t.Icon ? <t.Icon size={14} aria-hidden /> : null}
      {label}
    </span>
  );
}

/** Progress bar; `marker` draws a thin tick (e.g. "where you should be today"). */
export function Progress({ value, tone = "neutral", marker, label }: { value: number; tone?: Tone; marker?: number; label: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className="relative h-2 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <div className={cn("h-full rounded-full transition-[width]", TONES[tone].bar)} style={{ width: `${pct}%` }} />
      {marker != null && marker > 0 && marker < 1 ? (
        <div className="absolute top-0 h-full w-0.5 bg-ink/50" style={{ left: `${marker * 100}%` }} title="Ritmo esperado até hoje" />
      ) : null}
    </div>
  );
}
