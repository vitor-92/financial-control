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
  /** Savings line = money sent to savings/debt + what was left over, so the lines add up to the income. */
  lines: SplitLine[];
  /** Income not spent on any group: implicit savings sitting in the account (negative = overspent). */
  unallocatedCents: Cents;
  insights: string[];
}

export function analyzeSplit(input: SplitAnalysisInput): SplitAnalysis {
  const target = input.target ?? DEFAULT_SPLIT;
  const income = Math.max(0, input.monthlyIncomeCents);
  const groups: Array<keyof SplitTarget> = ["essencial", "estilo", "financeiro"];
  const spent = (group: keyof SplitTarget) => Math.max(0, input.spentByGroup[group]);
  const unallocated = income - groups.reduce((s, g) => s + spent(g), 0);
  const lines = groups.map((group): SplitLine => {
    const actual = spent(group) + (group === "financeiro" ? Math.max(0, unallocated) : 0);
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
  const insights: string[] = [];
  const [needs, wants, savings] = lines as [SplitLine, SplitLine, SplitLine];

  if (income === 0) {
    insights.push("Sem renda identificada no período — categorize suas entradas para destravar o planejamento.");
  } else {
    if (needs.deltaCents > 0)
      insights.push(`Gastos essenciais estão ${pct(needs.actualRatio)} da renda (meta ${pct(needs.targetRatio)}). Revise moradia, contas e transporte.`);
    if (wants.deltaCents > 0)
      insights.push(`Estilo de vida consome ${pct(wants.actualRatio)} da renda — ${Math.round((wants.actualRatio - wants.targetRatio) * 100)} pontos acima da meta.`);
    if (unallocated < 0)
      insights.push(`Os gastos passaram da renda em ${pct(-unallocated / income)}: o mês fecha no vermelho.`);
    else if (savings.deltaCents < 0)
      insights.push(`Sobram ${pct(savings.actualRatio)} da renda para poupança e dívidas; a meta é ${pct(savings.targetRatio)}.`);
    else insights.push(`Ótimo: ${pct(savings.actualRatio)} da renda vão para poupança e dívidas.`);
  }
  return { lines, unallocatedCents: unallocated, insights };
}

export const RESERVE_MONTHS = 6;

/**
 * Emergency reserve: six months of what the household needs to run. Essential spending is the
 * base because it always exists; detected recurring bills only raise it when they are higher.
 */
export function emergencyReserve(input: { essentialMonthlyCents: Cents; fixedMonthlyCents: Cents }): { monthlyBaseCents: Cents; targetCents: Cents } {
  const base = Math.max(0, input.essentialMonthlyCents, input.fixedMonthlyCents);
  return { monthlyBaseCents: base, targetCents: base * RESERVE_MONTHS };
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
      { label: input.receivedIncomeCents >= input.expectedIncomeCents ? "Renda recebida" : "Renda esperada", cents: incomeBasis },
      { label: "Já gasto", cents: 0 - input.spentCents },
      { label: "Contas a vencer", cents: 0 - input.upcomingBillsCents },
      { label: "Reservado para metas", cents: 0 - input.plannedSavingsCents },
    ],
  };
}

function pct(r: number): string {
  return `${Math.round(r * 100)}%`;
}
