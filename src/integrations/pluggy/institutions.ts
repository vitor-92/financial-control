/**
 * Institution identity for connections. Pure.
 *
 * Aggregator connectors (MeuPluggy) create ONE item per underlying bank, but every item reports
 * the aggregator as its connector ("MeuPluggy"). The real bank only shows up in the account
 * names ("Nu Pagamentos S.A. - Instituição de Pagamento"), so we derive a readable name and a
 * brand color from them. Logos of the underlying banks are not exposed for these items.
 */
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Matched against the normalized account name; first hit wins (more specific first). */
const BRANDS: Array<{ match: RegExp; name: string; color: string }> = [
  { match: /\bnu pagamentos\b|\bnubank\b|\bnu financeira\b/, name: "Nubank", color: "#820ad1" },
  { match: /\bbanco inter\b|\binter s\.?a\b|^inter\b/, name: "Inter", color: "#ff7a00" },
  { match: /\bc6\b/, name: "C6 Bank", color: "#242424" },
  { match: /\bitau\b|\biti\b/, name: "Itaú", color: "#ec7000" },
  { match: /\bbradesco\b|\bnext\b/, name: "Bradesco", color: "#cc092f" },
  { match: /\bbanco do brasil\b|\bbb\b/, name: "Banco do Brasil", color: "#465eff" },
  { match: /\bsantander\b/, name: "Santander", color: "#ec0000" },
  { match: /\bcaixa\b/, name: "Caixa", color: "#005ca9" },
  { match: /\bbtg\b/, name: "BTG Pactual", color: "#0b2341" },
  { match: /\bxp\b/, name: "XP", color: "#1a1a1a" },
  { match: /\bmercado ?pago\b/, name: "Mercado Pago", color: "#009ee3" },
  { match: /\bpicpay\b/, name: "PicPay", color: "#11c76f" },
  { match: /\bpagbank\b|\bpagseguro\b/, name: "PagBank", color: "#1bb99a" },
  { match: /\bsicoob\b/, name: "Sicoob", color: "#003641" },
  { match: /\bsicredi\b/, name: "Sicredi", color: "#3fa110" },
  { match: /\bneon\b/, name: "Neon", color: "#0a63e5" },
  { match: /\boriginal\b/, name: "Banco Original", color: "#00a651" },
  { match: /\bwill bank\b/, name: "Will Bank", color: "#ffd500" },
  { match: /\bagibank\b/, name: "Agibank", color: "#0065b3" },
  { match: /\bsafra\b/, name: "Safra", color: "#0b1f44" },
  { match: /\bmodal\b/, name: "Modal", color: "#1d1d1b" },
  { match: /\brico\b/, name: "Rico", color: "#ff5a00" },
  { match: /\bclear\b/, name: "Clear", color: "#00a0e1" },
];

export interface InstitutionIdentity {
  name: string;
  color: string | null;
}

/** "Banco Exemplo S.A. - Instituição de Pagamento (Conta X)" → "Banco Exemplo". */
function cleanLegalName(name: string): string {
  return name
    .split(/ - |\(/)[0]!
    .replace(/\b(s\.?\s?a\.?|ltda\.?|instituic[aã]o de pagamento)\s*$/i, "")
    .replace(/[\s,.-]+$/, "")
    .trim();
}

export function institutionFromAccountNames(names: readonly string[]): InstitutionIdentity | null {
  const usable = names.map((n) => n.trim()).filter(Boolean);
  if (usable.length === 0) return null;
  for (const n of usable) {
    const hit = BRANDS.find((b) => b.match.test(norm(n)));
    if (hit) return { name: hit.name, color: hit.color };
  }
  const cleaned = cleanLegalName(usable[0]!);
  return cleaned ? { name: cleaned, color: null } : null;
}

export const brandColorFor = (name: string): string | null => BRANDS.find((b) => b.match.test(norm(name)))?.color ?? null;

/** Connectors that proxy other banks (one item per underlying bank). Matched by name: ids differ per environment. */
export const isAggregatorConnector = (connectorName: string) => norm(connectorName).replace(/\s/g, "") === "meupluggy";

export interface ConnectionLike {
  connectorName: string;
  connectorImageUrl: string | null;
  primaryColor: string | null;
  displayName?: string | null;
}

/**
 * How a connection is presented everywhere (switcher, Contas, tabelas, MCP).
 * User/derived `displayName` wins; aggregator items show the real bank with its brand color
 * instead of the aggregator logo, plus `via` so the UI can say where the data comes from.
 */
export function connectionBrand(c: ConnectionLike): { label: string; imageUrl: string | null; color: string | null; via: string | null } {
  const aggregator = isAggregatorConnector(c.connectorName);
  const label = c.displayName?.trim() || c.connectorName;
  if (aggregator && c.displayName) {
    return { label, imageUrl: null, color: brandColorFor(label) ?? c.primaryColor, via: c.connectorName };
  }
  return { label, imageUrl: c.connectorImageUrl, color: c.primaryColor, via: null };
}
