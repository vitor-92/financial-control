import type { Cents } from "./money";

/**
 * Savings planner. Implements the 50/30/20 framework (needs / wants / savings)
 * adapted to the category groups, plus a "seguro para gastar" (safe-to-spend)
 * number — the single most useful figure in apps like Copilot and Mobills.
 */
export interface SplitTarget {
  essencial: number;
  estilo: number;
  financeiro: number;
}

export const DEFAULT_SPLIT: SplitTarget = { essencial: 0.5, estilo: 0.3, financeiro: 0.2 };

export interface SplitAnalysisInput {
  monthlyIncomeCents: Cents;
  spentByGroup: { essencial: Cents; estilo: Cents; financeiro: Cents };
  target?: SplitTarget;
}

export interface SplitLine {
  group: keyof SplitTarget;
  targetRatio: number;
  actualRatio: number;
  targetCents: Cents;
  actualCents: Cents;
  /** Positive = above target (overspending for needs/wants, over-saving for savings). */
  deltaCents: Cents;
}

export interface SplitAnalysis {
  lines: SplitLine[];
  /** Income not allocated to any group — implicit savings sitting in the account. */
  unallocatedCents: Cents;
  insights: string[];
}

export function analyzeSplit(input: SplitAnalysisInput): SplitAnalysis {
  const target = input.target ?? DEFAULT_SPLIT;
  const income = Math.max(0, input.monthlyIncomeCents);
  const groups: Array<keyof SplitTarget> = ["essencial", "estilo", "financeiro"];
  const lines = groups.map((group): SplitLine => {
    const actual = Math.max(0, input.spentByGroup[group]);
    const targetCents = Math.round(income * target[group]);
    return {
      group,
      targetRatio: target[group],
      actualRatio: income > 0 ? actual / income : 0,
      targetCents,
      actualCents: actual,
      deltaCents: actual - targetCents,
    };
  });
  const allocated = lines.reduce((s, l) => s + l.actualCents, 0);
  const unallocated = income - allocated;
  const insights: string[] = [];
  const [needs, wants, savings] = lines as [SplitLine, SplitLine, SplitLine];

  if (income === 0) {
    insights.push("Sem renda identificada no período — categorize suas entradas para destravar o planejamento.");
  } else {
    if (needs.deltaCents > 0)
      insights.push(`Gastos essenciais estão ${pct(needs.actualRatio)} da renda (meta ${pct(needs.targetRatio)}). Revise moradia, contas e transporte.`);
    if (wants.deltaCents > 0)
      insights.push(`Estilo de vida consome ${pct(wants.actualRatio)} da renda — ${pct(wants.actualRatio - wants.targetRatio)} acima da meta.`);
    const effectiveSavings = savings.actualCents + Math.max(0, unallocated);
    if (effectiveSavings < savings.targetCents)
      insights.push(`Você está guardando ${pct(effectiveSavings / income)} da renda; a meta é ${pct(savings.targetRatio)}.`);
    else insights.push(`Ótimo: você está guardando ${pct(effectiveSavings / income)} da renda.`);
  }
  return { lines, unallocatedCents: unallocated, insights };
}

export interface SafeToSpendInput {
  expectedIncomeCents: Cents;
  /** Income already received this month. */
  receivedIncomeCents: Cents;
  /** Consumption spending so far this month (positive). */
  spentCents: Cents;
  /** Recurring bills expected for the rest of the month (positive). */
  upcomingBillsCents: Cents;
  /** Monthly contributions planned for goals (positive). */
  plannedSavingsCents: Cents;
}

export interface SafeToSpend {
  safeToSpendCents: Cents;
  incomeBasisCents: Cents;
  breakdown: Array<{ label: string; cents: Cents }>;
}

export function computeSafeToSpend(input: SafeToSpendInput): SafeToSpend {
  const incomeBasis = Math.max(input.expectedIncomeCents, input.receivedIncomeCents);
  const safe = incomeBasis - input.spentCents - input.upcomingBillsCents - input.plannedSavingsCents;
  return {
    safeToSpendCents: safe,
    incomeBasisCents: incomeBasis,
    breakdown: [
      { label: "Renda do mês", cents: incomeBasis },
      { label: "Já gasto", cents: -input.spentCents },
      { label: "Contas a vencer", cents: -input.upcomingBillsCents },
      { label: "Reservado para metas", cents: -input.plannedSavingsCents },
    ],
  };
}

function pct(r: number): string {
  return `${Math.round(r * 100)}%`;
}
