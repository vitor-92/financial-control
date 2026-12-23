/** Display only: every number arrives calculated from Rust (`crates/core`). */

/** `YYYY-MM`. */
export type Month = string;

const real = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compactReal = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });
const wholeReal = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const plain = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatBRL(cents: number, { compact = false, signed = false }: { compact?: boolean; signed?: boolean } = {}): string {
  const text = (compact ? compactReal : real).format(cents / 100 || 0); // −0 would print "-R$ 0,00"
  return signed && cents > 0 ? `+${text}` : text;
}

/** "R$ 1.235", for secondary numbers. */
export const formatWhole = (cents: number) => wholeReal.format(cents / 100 || 0);

/** "1.234,56", to prefill a field. */
export const formatInput = (cents: number) => plain.format(cents / 100 || 0);

export const percent = (ratio: number | null) => (ratio == null ? "—" : `${Math.round(ratio * 100)}%`);

export function addMonths(month: Month, delta: number): Month {
  const [year = 0, number = 1] = month.split("-").map(Number);
  const index = year * 12 + number - 1 + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

const monthLabel = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
const monthShort = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });

export function formatMonth(month: Month): string {
  const label = monthLabel.format(new Date(`${month}-01T00:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export const formatMonthShort = (month: Month) => monthShort.format(new Date(`${month}-01T00:00:00Z`)).replace(".", "");

export const formatDay = (date: string) => dayLabel.format(new Date(`${date}T00:00:00Z`)).replace(".", "");

export const formatDate = (date: string) => date.slice(0, 10).split("-").reverse().join("/");

export const formatMoment = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Lower case, no accents: for searching in a list already on screen. */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
