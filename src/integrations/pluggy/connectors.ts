import type { Connector } from "pluggy-sdk";

/**
 * Institution catalogue for the "which bank?" picker. Pure: maps Pluggy's Connector
 * into the small shape the browser needs and decides how to group/order it.
 * Which connectors exist depends on the Pluggy plan (trial apps only see sandbox +
 * MeuPluggy), so nothing here hard-codes availability — only presentation.
 */
export interface BankOption {
  id: number;
  name: string;
  imageUrl: string | null;
  primaryColor: string | null;
  type: Connector["type"];
  isOpenFinance: boolean;
  isSandbox: boolean;
  /** Login happens on the institution's own site/app (OAuth / Open Finance redirect). */
  oauth: boolean;
  health: "ONLINE" | "OFFLINE" | "UNSTABLE";
  isBeta: boolean;
}

export type BankSection = "recomendado" | "bancos" | "empresas" | "investimentos" | "outros" | "teste";

export const SECTION_LABELS: Record<BankSection, string> = {
  recomendado: "Recomendado",
  bancos: "Bancos, carteiras e cartões",
  empresas: "Contas PJ",
  investimentos: "Investimentos",
  outros: "Outros",
  teste: "Instituições de teste (sandbox)",
};

export const SECTION_ORDER: BankSection[] = ["recomendado", "bancos", "empresas", "investimentos", "outros", "teste"];

/** Most-used institutions in Brazil, shown first inside their section. Matching is accent/case-insensitive. */
const POPULAR = ["nubank", "itau", "bradesco", "banco do brasil", "santander", "caixa", "inter", "c6", "btg", "xp", "mercado pago", "picpay", "sicoob", "sicredi"];

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function color(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const v = raw.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : null;
}

export function mapConnector(c: Connector): BankOption {
  return {
    id: c.id,
    name: c.name,
    imageUrl: c.imageUrl || null,
    primaryColor: color(c.primaryColor),
    type: c.type,
    isOpenFinance: Boolean(c.isOpenFinance),
    isSandbox: Boolean(c.isSandbox),
    oauth: Boolean(c.oauth),
    health: c.health?.status ?? "ONLINE",
    isBeta: c.health?.stage === "BETA",
  };
}

/** MeuPluggy aggregates the user's own real banks behind a single free connector. */
export const isMeuPluggy = (b: Pick<BankOption, "name">) => norm(b.name).replace(/\s/g, "") === "meupluggy";

export function sectionOf(b: BankOption): BankSection {
  if (b.isSandbox) return "teste";
  if (isMeuPluggy(b)) return "recomendado";
  switch (b.type) {
    case "PERSONAL_BANK":
    case "PAYMENT_ACCOUNT":
    case "DIGITAL_ECONOMY":
      return "bancos";
    case "BUSINESS_BANK":
      return "empresas";
    case "INVESTMENT":
      return "investimentos";
    default:
      return "outros";
  }
}

function popularity(name: string): number {
  const n = norm(name);
  const i = POPULAR.findIndex((p) => n === p || n.startsWith(`${p} `) || n.startsWith(`banco ${p}`));
  return i === -1 ? POPULAR.length : i;
}

/** Popular first, then alphabetical (pt-BR); Open Finance before a direct connector of the same name. */
export function compareBanks(a: BankOption, b: BankOption): number {
  return popularity(a.name) - popularity(b.name) || a.name.localeCompare(b.name, "pt-BR") || Number(b.isOpenFinance) - Number(a.isOpenFinance);
}

export function groupBanks(options: BankOption[]): Array<{ section: BankSection; label: string; banks: BankOption[] }> {
  const buckets = new Map<BankSection, BankOption[]>();
  for (const o of options) buckets.set(sectionOf(o), [...(buckets.get(sectionOf(o)) ?? []), o]);
  return SECTION_ORDER.filter((s) => buckets.has(s)).map((s) => ({ section: s, label: SECTION_LABELS[s], banks: [...buckets.get(s)!].sort(compareBanks) }));
}

/** Accent-insensitive name search used by the picker. */
export function matchesQuery(b: Pick<BankOption, "name">, query: string): boolean {
  const q = norm(query.trim());
  return q === "" || norm(b.name).includes(q);
}
