import { addDays, addMonths, diffDays, parts, daysInMonth, type ISODate } from "./dates";
import type { Cents } from "./money";
import { merchantKey, prettifyDescription } from "./text";

export type Cadence = "semanal" | "quinzenal" | "mensal" | "bimestral" | "anual";

export interface RecurringCandidateTx {
  id: string;
  date: ISODate;
  amountCents: Cents;
  description: string;
  merchantName?: string | null;
  categoryId?: string | null;
  totalInstallments?: number | null;
}

export interface RecurringSeries {
  key: string;
  label: string;
  cadence: Cadence;
  direction: "in" | "out";
  averageAmountCents: Cents;
  lastAmountCents: Cents;
  lastDate: ISODate;
  nextDate: ISODate;
  occurrences: number;
  /** 0..1 — how regular both the interval and the amount are. */
  confidence: number;
  isActive: boolean;
  categoryId: string | null;
  transactionIds: string[];
}

const CADENCES: ReadonlyArray<{ cadence: Cadence; days: number; tolerance: number; minOccurrences: number }> = [
  { cadence: "semanal", days: 7, tolerance: 2, minOccurrences: 4 },
  { cadence: "quinzenal", days: 14, tolerance: 3, minOccurrences: 3 },
  { cadence: "mensal", days: 30, tolerance: 5, minOccurrences: 3 },
  { cadence: "bimestral", days: 61, tolerance: 7, minOccurrences: 3 },
  { cadence: "anual", days: 365, tolerance: 20, minOccurrences: 2 },
];

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function coefficientOfVariation(values: number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean === 0) return 0;
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / Math.abs(mean);
}

function nextOccurrence(last: ISODate, cadence: Cadence, intervalDays: number): ISODate {
  if (cadence === "mensal" || cadence === "bimestral" || cadence === "anual") {
    const step = cadence === "mensal" ? 1 : cadence === "bimestral" ? 2 : 12;
    const { d } = parts(last);
    const month = addMonths(last.slice(0, 7), step);
    const day = Math.min(d, daysInMonth(month));
    return `${month}-${String(day).padStart(2, "0")}`;
  }
  return addDays(last, Math.round(intervalDays));
}

/**
 * Detect subscriptions, bills and salaries from transaction history
 * (the "Recorrentes" screen popularised by Copilot/Monarch).
 *
 * Heuristic, deliberately explainable:
 *  1. group by merchant key + direction;
 *  2. the median interval between occurrences must fit a known cadence;
 *  3. ≥70% of intervals must fall within that cadence's tolerance;
 *  4. amounts must be reasonably stable (CV ≤ 0.35 — utilities vary, subscriptions don't).
 * Installment purchases ("parcelas") are excluded: they are finite, not recurring.
 */
export function detectRecurring(txs: readonly RecurringCandidateTx[], today: ISODate): RecurringSeries[] {
  const groups = new Map<string, RecurringCandidateTx[]>();
  for (const tx of txs) {
    if (tx.amountCents === 0 || (tx.totalInstallments ?? 0) > 1) continue;
    const key = merchantKey(tx.merchantName || tx.description);
    if (!key) continue;
    const groupKey = `${tx.amountCents < 0 ? "out" : "in"}:${key}`;
    const list = groups.get(groupKey) ?? [];
    list.push(tx);
    groups.set(groupKey, list);
  }

  const series: RecurringSeries[] = [];
  for (const [groupKey, list] of groups) {
    // Collapse same-day duplicates (e.g. split charges) into one occurrence.
    const byDay = new Map<ISODate, RecurringCandidateTx[]>();
    for (const tx of list) byDay.set(tx.date, [...(byDay.get(tx.date) ?? []), tx]);
    const days = [...byDay.keys()].sort();
    if (days.length < 2) continue;

    const intervals = days.slice(1).map((d, i) => diffDays(d, days[i]!));
    const med = median(intervals);
    const fit = CADENCES.find((c) => Math.abs(med - c.days) <= c.tolerance);
    if (!fit || days.length < fit.minOccurrences) continue;

    const regular = intervals.filter((iv) => Math.abs(iv - fit.days) <= fit.tolerance * 1.5).length / intervals.length;
    if (regular < 0.7) continue;

    const amounts = days.map((d) => Math.abs(byDay.get(d)!.reduce((s, t) => s + t.amountCents, 0)));
    const cv = coefficientOfVariation(amounts);
    if (cv > 0.35) continue;

    const lastDay = days[days.length - 1]!;
    const lastTxs = byDay.get(lastDay)!;
    const sign = groupKey.startsWith("out") ? -1 : 1;
    const nextDate = nextOccurrence(lastDay, fit.cadence, med);
    const confidence = Math.round(Math.min(1, regular * (1 - cv) * Math.min(1, days.length / (fit.minOccurrences + 2))) * 100) / 100;
    const categoryCounts = new Map<string, number>();
    for (const tx of list) if (tx.categoryId) categoryCounts.set(tx.categoryId, (categoryCounts.get(tx.categoryId) ?? 0) + 1);
    const categoryId = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    series.push({
      key: groupKey,
      label: prettifyDescription(lastTxs[0]!.merchantName || lastTxs[0]!.description),
      cadence: fit.cadence,
      direction: sign < 0 ? "out" : "in",
      averageAmountCents: sign * Math.round(amounts.reduce((a, b) => a + b, 0) / amounts.length),
      lastAmountCents: sign * amounts[amounts.length - 1]!,
      lastDate: lastDay,
      nextDate,
      occurrences: days.length,
      confidence,
      isActive: diffDays(today, lastDay) <= fit.days + fit.tolerance * 2,
      categoryId,
      transactionIds: list.map((t) => t.id),
    });
  }
  return series.sort((a, b) => a.nextDate.localeCompare(b.nextDate));
}

/** Normalise any cadence to a monthly amount (for "custo fixo mensal"). */
export function monthlyEquivalent(series: Pick<RecurringSeries, "cadence" | "averageAmountCents">): Cents {
  const factor: Record<Cadence, number> = { semanal: 52 / 12, quinzenal: 26 / 12, mensal: 1, bimestral: 0.5, anual: 1 / 12 };
  return Math.round(series.averageAmountCents * factor[series.cadence]);
}
