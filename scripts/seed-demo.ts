/**
 * Realistic demo data (7 months of a fictional household) so the UI, the
 * planner and the MCP agent tools can be explored before connecting a bank.
 *
 *   npm run db:seed            → insert demo data (refuses if real connections exist)
 *   npm run db:seed -- --clear → remove ONLY demo data (ids prefixed "demo-")
 *
 * Deterministic: a seeded PRNG makes every run produce the same history.
 */
import { like, sql } from "drizzle-orm";
import { addDays, addMonths, daysInMonth, monthOf, monthsBetween, today } from "@/core/dates";
import { db as getDb } from "@/db/client";
import { accounts, budgets, connections, goalContributions, goals, rules, transactions } from "@/db/schema";
import { categorize, loadRuleSpecs } from "@/server/categorize";

const db = getDb();

function clear() {
  db.transaction((t) => {
    t.delete(transactions).where(like(transactions.id, "demo-%")).run();
    t.delete(goalContributions).where(like(goalContributions.id, "demo-%")).run();
    t.delete(goals).where(like(goals.id, "demo-%")).run();
    t.delete(budgets).where(like(budgets.id, "demo-%")).run();
    t.delete(rules).where(like(rules.id, "demo-%")).run();
    t.delete(accounts).where(like(accounts.id, "demo-%")).run();
  });
  console.log("✔ Demo data removed.");
}

if (process.argv.includes("--clear")) {
  clear();
  process.exit(0);
}

const realConnections = db.select({ n: sql<number>`count(*)` }).from(connections).get()?.n ?? 0;
if (realConnections > 0 && !process.argv.includes("--force")) {
  console.error("✖ This database already has real bank connections. Refusing to mix demo data (use --force to override).");
  process.exit(1);
}
clear();

// mulberry32 — tiny deterministic PRNG
let seed = 42;
const rand = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (min: number, max: number) => Math.round(min + rand() * (max - min));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

const now = today();
const endMonth = monthOf(now);
const months = monthsBetween(addMonths(endMonth, -6), endMonth);

db.insert(accounts)
  .values([
    { id: "demo-checking", source: "manual", type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Conta corrente (demo)", balanceCents: 8_432_17 },
    { id: "demo-card", source: "manual", type: "CREDIT", subtype: "CREDIT_CARD", name: "Cartão de crédito (demo)", balanceCents: 2_318_90, creditLimitCents: 12_000_00 },
    { id: "demo-savings", source: "manual", type: "INVESTMENT", name: "Reserva de emergência (demo)", balanceCents: 14_250_00 },
  ])
  .run();

type Seed = { account: string; date: string; description: string; amountCents: number; pluggyCategoryId: string | null };
const seeds: Seed[] = [];
let txSeq = 0;
const push = (s: Seed) => {
  if (s.date <= now) seeds.push(s);
};
const day = (month: string, d: number) => `${month}-${String(Math.min(d, daysInMonth(month))).padStart(2, "0")}`;

for (const m of months) {
  // Income
  push({ account: "demo-checking", date: day(m, 5), description: "TED SALARIO ACME TECNOLOGIA LTDA", amountCents: 9_850_00, pluggyCategoryId: "01010000" });
  if (rand() > 0.6) push({ account: "demo-checking", date: day(m, between(10, 25)), description: "PIX RECEBIDO FREELA DESIGN", amountCents: between(800_00, 2_500_00), pluggyCategoryId: "05070000" });
  // Fixed bills
  push({ account: "demo-checking", date: day(m, 10), description: "ALUGUEL APTO PIX IMOBILIARIA", amountCents: -2_800_00, pluggyCategoryId: "17010000" });
  push({ account: "demo-checking", date: day(m, 12), description: "ENEL DISTRIBUICAO ENERGIA", amountCents: -between(180_00, 290_00), pluggyCategoryId: "17020002" });
  push({ account: "demo-checking", date: day(m, 15), description: "SABESP AGUA", amountCents: -between(70_00, 110_00), pluggyCategoryId: "17020001" });
  push({ account: "demo-card", date: day(m, 7), description: "VIVO FIBRA INTERNET", amountCents: -129_90, pluggyCategoryId: "07010001" });
  push({ account: "demo-card", date: day(m, 8), description: "NETFLIX.COM", amountCents: -55_90, pluggyCategoryId: "09020000" });
  push({ account: "demo-card", date: day(m, 14), description: "SPOTIFY BRASIL", amountCents: -23_90, pluggyCategoryId: "09030000" });
  push({ account: "demo-card", date: day(m, 3), description: "SMARTFIT MENSALIDADE", amountCents: -129_90, pluggyCategoryId: "07030001" });
  push({ account: "demo-checking", date: day(m, 20), description: "UNIMED PLANO DE SAUDE", amountCents: -612_40, pluggyCategoryId: "200300000" });
  // Savings & card payment
  push({ account: "demo-checking", date: day(m, 6), description: "APLICACAO CDB LIQUIDEZ DIARIA", amountCents: -between(800_00, 1_500_00), pluggyCategoryId: "03020000" });
  push({ account: "demo-checking", date: day(m, 25), description: "PAGAMENTO FATURA CARTAO", amountCents: -between(2_200_00, 3_400_00), pluggyCategoryId: "05100000" });
  // Variable spending
  for (let i = 0; i < between(5, 8); i++)
    push({ account: "demo-card", date: day(m, between(1, 28)), description: pick(["PAO DE ACUCAR", "CARREFOUR HIPER", "ASSAI ATACADISTA", "HORTIFRUTI"]), amountCents: -between(60_00, 420_00), pluggyCategoryId: "10000000" });
  for (let i = 0; i < between(6, 12); i++)
    push({ account: "demo-card", date: day(m, between(1, 28)), description: pick(["PAG*IFOOD", "IFOOD *RESTAURANTE", "OUTBACK STEAKHOUSE", "STARBUCKS", "MADERO"]), amountCents: -between(25_00, 180_00), pluggyCategoryId: "11000000" });
  for (let i = 0; i < between(4, 9); i++)
    push({ account: "demo-card", date: day(m, between(1, 28)), description: pick(["UBER *TRIP", "99 TAXI", "POSTO SHELL", "SEM PARAR"]), amountCents: -between(15_00, 260_00), pluggyCategoryId: "19000000" });
  for (let i = 0; i < between(1, 4); i++)
    push({ account: "demo-card", date: day(m, between(1, 28)), description: pick(["AMAZON MARKETPLACE", "MERCADOLIVRE", "RENNER", "SHEIN"]), amountCents: -between(50_00, 600_00), pluggyCategoryId: "08010000" });
  if (rand() > 0.5) push({ account: "demo-card", date: day(m, between(1, 28)), description: pick(["DROGASIL", "DROGA RAIA"]), amountCents: -between(30_00, 180_00), pluggyCategoryId: "18020000" });
  if (rand() > 0.55) push({ account: "demo-card", date: day(m, between(1, 28)), description: pick(["CINEMARK", "INGRESSO.COM", "SYMPLA EVENTO"]), amountCents: -between(40_00, 300_00), pluggyCategoryId: "07040003" });
  if (rand() > 0.7) push({ account: "demo-checking", date: day(m, between(1, 28)), description: "PIX ENVIADO MARIA DIARISTA", amountCents: -between(180_00, 250_00), pluggyCategoryId: "05070000" });
}
// A trip and an installment purchase for flavour
const tripMonth = addMonths(endMonth, -3);
push({ account: "demo-card", date: day(tripMonth, 18), description: "LATAM AIRLINES", amountCents: -1_870_00, pluggyCategoryId: "12010000" });
push({ account: "demo-card", date: day(tripMonth, 19), description: "AIRBNB * HMXYZ", amountCents: -1_240_00, pluggyCategoryId: "12020000" });

const ruleSpecs = loadRuleSpecs(db);
db.transaction((t) => {
  for (const s of seeds) {
    const base = { description: s.description, descriptionRaw: s.description, merchantName: null, amountCents: s.amountCents, accountId: s.account, pluggyCategoryId: s.pluggyCategoryId };
    const cat = categorize(base, ruleSpecs);
    const isOld = s.date < addDays(now, -10);
    t.insert(transactions)
      .values({
        id: `demo-${String(++txSeq).padStart(5, "0")}`,
        ...base,
        date: s.date,
        status: "POSTED",
        categoryId: cat.categoryId,
        categorySource: cat.categorySource,
        isExcluded: cat.isExcluded ?? false,
        // Older history is "already reviewed"; the last 10 days populate the review inbox.
        needsReview: isOld ? false : true,
      })
      .run();
  }
});

const createdAt = `${addMonths(endMonth, -6)}-01T00:00:00.000Z`;
db.insert(budgets)
  .values([
    { id: "demo-b1", categoryId: "mercado", amountCents: 1_400_00, rollover: false, createdAt },
    { id: "demo-b2", categoryId: "restaurantes", amountCents: 900_00, rollover: true, createdAt },
    { id: "demo-b3", categoryId: "transporte", amountCents: 700_00, rollover: false, createdAt },
    { id: "demo-b4", categoryId: "compras", amountCents: 600_00, rollover: false, createdAt },
    { id: "demo-b5", categoryId: "lazer", amountCents: 300_00, rollover: true, createdAt },
  ])
  .run();

const year = Number(endMonth.slice(0, 4));
db.insert(goals)
  .values([
    { id: "demo-g1", name: "Reserva de emergência", icon: "shield", color: "#0ea5e9", targetCents: 30_000_00, targetDate: `${year + 2}-06-30`, linkedAccountId: "demo-savings", priority: 1 },
    { id: "demo-g2", name: "Viagem para o Japão", icon: "plane", color: "#f97316", targetCents: 25_000_00, targetDate: `${year + 1}-10-01`, priority: 2 },
    { id: "demo-g3", name: "Trocar de notebook", icon: "laptop", color: "#a855f7", targetCents: 9_000_00, targetDate: null, priority: 3 },
  ])
  .run();
let cSeq = 0;
for (const m of months.slice(1)) {
  db.insert(goalContributions).values({ id: `demo-c${++cSeq}`, goalId: "demo-g1", date: day(m, 6), amountCents: between(600_00, 900_00), note: "Aporte CDB" }).run();
  db.insert(goalContributions).values({ id: `demo-c${++cSeq}`, goalId: "demo-g2", date: day(m, 6), amountCents: between(900_00, 1_300_00) }).run();
  if (rand() > 0.4) db.insert(goalContributions).values({ id: `demo-c${++cSeq}`, goalId: "demo-g3", date: day(m, 6), amountCents: between(200_00, 500_00) }).run();
}
db.insert(rules)
  .values({ id: "demo-r1", name: "Diarista é Moradia", pattern: "diarista", setCategoryId: "moradia", setDescription: "Diarista", priority: 10 })
  .run();

console.log(`✔ Demo data: ${seeds.length} transações em ${months.length} meses, 3 contas, 5 orçamentos, 3 metas.`);
