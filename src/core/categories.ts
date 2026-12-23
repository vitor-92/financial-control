import type { CategoryGroup, CategoryKind } from "@/db/schema";
import { normalizeText } from "./text";

/**
 * The app's category taxonomy (pt-BR), inspired by how Monarch/Mobills group
 * spending, and wired to the 50/30/20 planner via `group`:
 *   essencial → needs (50%) · estilo → wants (30%) · financeiro → savings/debt (20%)
 */
export interface CategoryDef {
  id: string;
  name: string;
  kind: CategoryKind;
  group: CategoryGroup;
  icon: string; // lucide icon name
  color: string;
}

export const SYSTEM_CATEGORIES: readonly CategoryDef[] = [
  // Renda
  { id: "salario", name: "Salário", kind: "income", group: "renda", icon: "briefcase", color: "#16a34a" },
  { id: "renda-extra", name: "Renda extra", kind: "income", group: "renda", icon: "sparkles", color: "#22c55e" },
  { id: "rendimentos", name: "Rendimentos", kind: "income", group: "renda", icon: "trending-up", color: "#15803d" },
  { id: "outras-receitas", name: "Outras receitas", kind: "income", group: "renda", icon: "arrow-down-left", color: "#4ade80" },
  // Essenciais (necessidades)
  { id: "moradia", name: "Moradia", kind: "expense", group: "essencial", icon: "house", color: "#2563eb" },
  { id: "contas-casa", name: "Contas da casa", kind: "expense", group: "essencial", icon: "plug", color: "#3b82f6" },
  { id: "mercado", name: "Mercado", kind: "expense", group: "essencial", icon: "shopping-basket", color: "#0ea5e9" },
  { id: "transporte", name: "Transporte", kind: "expense", group: "essencial", icon: "car", color: "#06b6d4" },
  { id: "saude", name: "Saúde", kind: "expense", group: "essencial", icon: "heart-pulse", color: "#ef4444" },
  { id: "educacao", name: "Educação", kind: "expense", group: "essencial", icon: "graduation-cap", color: "#8b5cf6" },
  { id: "seguros", name: "Seguros", kind: "expense", group: "essencial", icon: "shield", color: "#6366f1" },
  { id: "impostos-taxas", name: "Impostos e taxas", kind: "expense", group: "essencial", icon: "landmark", color: "#64748b" },
  // Estilo de vida (desejos)
  { id: "restaurantes", name: "Restaurantes e delivery", kind: "expense", group: "estilo", icon: "utensils", color: "#f97316" },
  { id: "compras", name: "Compras", kind: "expense", group: "estilo", icon: "shopping-bag", color: "#ec4899" },
  { id: "assinaturas", name: "Assinaturas", kind: "expense", group: "estilo", icon: "repeat", color: "#a855f7" },
  { id: "lazer", name: "Lazer", kind: "expense", group: "estilo", icon: "party-popper", color: "#f59e0b" },
  { id: "viagens", name: "Viagens", kind: "expense", group: "estilo", icon: "plane", color: "#14b8a6" },
  { id: "bem-estar", name: "Academia e bem-estar", kind: "expense", group: "estilo", icon: "dumbbell", color: "#84cc16" },
  { id: "pets", name: "Pets", kind: "expense", group: "estilo", icon: "paw-print", color: "#d97706" },
  { id: "presentes-doacoes", name: "Presentes e doações", kind: "expense", group: "estilo", icon: "gift", color: "#e11d48" },
  { id: "pix-terceiros", name: "Pix e transferências a terceiros", kind: "expense", group: "estilo", icon: "send", color: "#94a3b8" },
  { id: "outros", name: "Outros", kind: "expense", group: "estilo", icon: "circle-help", color: "#9ca3af" },
  // Financeiro (poupança e dívidas)
  { id: "investimentos", name: "Investimentos", kind: "expense", group: "financeiro", icon: "piggy-bank", color: "#059669" },
  { id: "dividas", name: "Empréstimos e financiamentos", kind: "expense", group: "financeiro", icon: "receipt", color: "#dc2626" },
  { id: "tarifas-juros", name: "Tarifas e juros", kind: "expense", group: "financeiro", icon: "percent", color: "#b91c1c" },
  // Transferências (fora dos relatórios de gasto)
  { id: "transferencias", name: "Transferências entre contas", kind: "transfer", group: "transferencia", icon: "arrow-left-right", color: "#78716c" },
  { id: "pagamento-fatura", name: "Pagamento de fatura", kind: "transfer", group: "transferencia", icon: "credit-card", color: "#a8a29e" },
] as const;

/** A category's kind follows its group: renda → income, transferência → transfer, the rest are expenses. */
export function kindForGroup(group: CategoryGroup): CategoryKind {
  if (group === "renda") return "income";
  if (group === "transferencia") return "transfer";
  return "expense";
}

/** URL/id-safe slug from a display name ("Financiamento do carro" → "financiamento-do-carro"). */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** First free id for a new category: "academia", then "academia-2", "academia-3"… */
export function uniqueCategoryId(name: string, taken: ReadonlySet<string>): string {
  const base = slugify(name) || "categoria";
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export const GROUP_LABELS: Record<CategoryGroup, string> = {
  renda: "Renda",
  essencial: "Essenciais",
  estilo: "Estilo de vida",
  financeiro: "Poupança e dívidas",
  transferencia: "Transferências",
};

/**
 * Pluggy category id (8-9 digit hierarchical code) → app category, longest prefix wins.
 * Full Pluggy tree: `npm run pluggy:check -- --categories`.
 */
const PLUGGY_PREFIX_MAP: ReadonlyArray<readonly [prefix: string, categoryId: string]> = [
  ["0101", "salario"],
  ["0102", "salario"], // aposentadoria
  ["0103", "renda-extra"],
  ["0104", "outras-receitas"],
  ["0105", "renda-extra"],
  ["01", "outras-receitas"],
  ["0201", "tarifas-juros"],
  ["0202", "tarifas-juros"],
  ["02", "dividas"],
  ["0306", "rendimentos"],
  ["03", "investimentos"],
  ["04", "transferencias"], // mesma titularidade
  ["0506", "transferencias"], // interna
  ["0510", "pagamento-fatura"],
  ["05", "pix-terceiros"],
  ["0601", "transferencias"], // saldo bloqueado
  ["06", "outros"], // pensão alimentícia (revisar)
  ["0701", "contas-casa"], // internet, celular, TV
  ["0702", "educacao"],
  ["0703", "bem-estar"],
  ["0704", "lazer"],
  ["07", "contas-casa"],
  ["0803", "pets"],
  ["0809", "outras-receitas"], // cashback
  ["08", "compras"],
  ["09", "assinaturas"],
  ["10", "mercado"],
  ["11", "restaurantes"],
  ["12", "viagens"],
  ["13", "presentes-doacoes"],
  ["14", "lazer"],
  ["15", "impostos-taxas"],
  ["16", "tarifas-juros"],
  ["1701", "moradia"],
  ["1702", "contas-casa"],
  ["1704", "impostos-taxas"], // IPTU
  ["17", "moradia"],
  ["18", "saude"],
  ["19", "transporte"],
  ["20", "seguros"],
  ["21", "lazer"],
] as const;

const SORTED_PREFIXES = [...PLUGGY_PREFIX_MAP].sort((a, b) => b[0].length - a[0].length);

/** Categories whose Pluggy mapping is ambiguous enough that a human should confirm. */
const LOW_CONFIDENCE = new Set(["pix-terceiros", "outros", "outras-receitas"]);

export interface MappedCategory {
  categoryId: string;
  confident: boolean;
}

export const CARD_BILL_CATEGORY = "pagamento-fatura";

/** Banks often report a card bill as a generic transfer; the description is unambiguous. */
export function isCardBillPayment(description: string, amountCents: number): boolean {
  return amountCents < 0 && /^(pagamento|pagto|pgto)\.?( de| da)? fatura\b/.test(normalizeText(description));
}

/**
 * Map a Pluggy category to the app taxonomy, taking money direction into
 * account (an inbound "Transfer - PIX" is income-ish, an outbound one is spending).
 */
export function mapPluggyCategory(pluggyCategoryId: string | null | undefined, amountCents: number): MappedCategory {
  const inflow = amountCents > 0;
  if (!pluggyCategoryId) {
    return { categoryId: inflow ? "outras-receitas" : "outros", confident: false };
  }
  const hit = SORTED_PREFIXES.find(([prefix]) => pluggyCategoryId.startsWith(prefix));
  let categoryId = hit?.[1] ?? (inflow ? "outras-receitas" : "outros");

  // Direction fix-ups.
  if (inflow && categoryId === "pix-terceiros") categoryId = "outras-receitas";
  if (!inflow && categoryId === "rendimentos") categoryId = "investimentos";
  if (inflow && categoryId === "investimentos") categoryId = "transferencias"; // resgate
  const def = SYSTEM_CATEGORIES.find((c) => c.id === categoryId);
  if (inflow && def?.kind === "expense") {
    // Refunds/estornos keep the expense category so they net against spending.
    return { categoryId, confident: false };
  }
  return { categoryId, confident: !LOW_CONFIDENCE.has(categoryId) };
}
