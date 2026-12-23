/**
 * Money primitives. All arithmetic happens on integer cents; floats only exist
 * at the boundaries (Pluggy payloads, user input) and are converted here.
 * See ADR-0002.
 */
export type Cents = number;

/** Convert a decimal amount (e.g. 12.345 from an API) to integer cents, half-away-from-zero. */
export function toCents(amount: number): Cents {
  if (!Number.isFinite(amount)) throw new RangeError(`Invalid amount: ${amount}`);
  // Correct binary float noise (1.005 → 100.49999…) before rounding.
  const scaled = Number((amount * 100).toFixed(6));
  return Math.sign(scaled) * Math.round(Math.abs(scaled));
}

export function fromCents(cents: Cents): number {
  return cents / 100;
}

/** Parse user input in pt-BR ("1.234,56", "R$ 10", "-3,5") or plain ("1234.56"). */
export function parseBRL(input: string): Cents {
  const trimmed = input.replace(/\s|R\$/g, "");
  if (!trimmed) throw new RangeError("Empty amount");
  const negative = trimmed.startsWith("-");
  const body = trimmed.replace(/^[-+]/, "");
  let normalized: string;
  if (body.includes(",")) {
    normalized = body.replace(/\./g, "").replace(",", ".");
  } else if ((body.match(/\./g) ?? []).length > 1 || /^\d{1,3}(\.\d{3})+$/.test(body)) {
    normalized = body.replace(/\./g, ""); // "1.234.567" thousands separators
  } else {
    normalized = body;
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) throw new RangeError(`Invalid amount: ${input}`);
  const cents = toCents(Number(normalized));
  return negative ? -cents : cents;
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brlCompact = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
});

export function formatBRL(cents: Cents, opts: { compact?: boolean; signed?: boolean } = {}): string {
  const value = fromCents(cents) || 0; // −0 would print "-R$ 0,00"
  const text = (opts.compact ? brlCompact : brl).format(value);
  if (opts.signed && cents > 0) return `+${text}`;
  return text;
}

export function sumCents(values: Iterable<Cents>): Cents {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

/** Split `total` into `parts` integer shares that add up exactly (remainder goes to the first shares). */
export function allocate(total: Cents, parts: number): Cents[] {
  if (!Number.isInteger(parts) || parts <= 0) throw new RangeError("parts must be a positive integer");
  const base = Math.trunc(total / parts);
  let remainder = total - base * parts;
  return Array.from({ length: parts }, () => {
    if (remainder === 0) return base;
    const step = Math.sign(remainder);
    remainder -= step;
    return base + step;
  });
}

/** Percentage as a 0..n ratio, safe for zero denominators. */
export function ratio(part: Cents, whole: Cents): number {
  if (whole === 0) return part === 0 ? 0 : 1;
  return part / whole;
}
