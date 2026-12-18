/**
 * Calendar helpers. A "date" in this app is an ISO `YYYY-MM-DD` string in the
 * user's local (Brazilian) calendar; a "month" is `YYYY-MM`. Working with
 * strings avoids every time-zone foot-gun around midnight UTC.
 */
export type ISODate = string; // YYYY-MM-DD
export type ISOMonth = string; // YYYY-MM

export const APP_TIME_ZONE = "America/Sao_Paulo";

const localDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Convert an API timestamp into the local calendar date.
 * Pluggy sends date-only values as midnight UTC (`2026-03-05T00:00:00.000Z`);
 * converting those to São Paulo time would shift them to the previous day, so a
 * value exactly at UTC midnight is treated as a pure date.
 */
export function toLocalDate(input: Date | string): ISODate {
  const d = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) throw new RangeError(`Invalid date: ${String(input)}`);
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0) {
    return d.toISOString().slice(0, 10);
  }
  return localDateFmt.format(d);
}

export function today(now: Date = new Date()): ISODate {
  return localDateFmt.format(now);
}

export function monthOf(date: ISODate): ISOMonth {
  return date.slice(0, 7);
}

export function parts(date: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = date.split("-").map(Number);
  return { y: y!, m: m!, d: d! };
}

export function daysInMonth(month: ISOMonth): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

export function addMonths(month: ISOMonth, delta: number): ISOMonth {
  const [y, m] = month.split("-").map(Number);
  const idx = y! * 12 + (m! - 1) + delta;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

export function monthRange(month: ISOMonth): { start: ISODate; end: ISODate } {
  return { start: `${month}-01`, end: `${month}-${String(daysInMonth(month)).padStart(2, "0")}` };
}

/** Inclusive list of months from `from` to `to`. */
export function monthsBetween(from: ISOMonth, to: ISOMonth): ISOMonth[] {
  const out: ISOMonth[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

const DAY_MS = 86_400_000;

export function toEpochDay(date: ISODate): number {
  const { y, m, d } = parts(date);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function fromEpochDay(day: number): ISODate {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(date: ISODate, delta: number): ISODate {
  return fromEpochDay(toEpochDay(date) + delta);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return toEpochDay(a) - toEpochDay(b);
}

/** Whole months from `from` until `to` (partial months round up, minimum 0). */
export function monthsUntil(from: ISODate, to: ISODate): number {
  const a = parts(from);
  const b = parts(to);
  let months = (b.y - a.y) * 12 + (b.m - a.m);
  if (b.d > a.d) months += 1;
  return Math.max(0, months);
}

const monthLabelFmt = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
const monthShortFmt = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" });
const dayFmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });

export function formatMonth(month: ISOMonth): string {
  const label = monthLabelFmt.format(new Date(`${month}-01T00:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatMonthShort(month: ISOMonth): string {
  return monthShortFmt.format(new Date(`${month}-01T00:00:00Z`)).replace(".", "");
}

export function formatDay(date: ISODate): string {
  return dayFmt.format(new Date(`${date}T00:00:00Z`)).replace(".", "");
}
