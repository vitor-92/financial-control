/**
 * Finanças MCP server — gives Claude (Claude Code, Claude Desktop, any MCP
 * client) structured, local-only access to the user's financial data.
 *
 * Design choices (see docs/agents.md § MCP):
 *  - Reuses the exact service layer the web UI uses → the agent and the UI can
 *    never disagree about a number.
 *  - Coarse, task-shaped tools (overview, budgets, goals…) instead of raw SQL:
 *    fewer round-trips, smaller outputs, no way to corrupt the DB.
 *  - Every tool is annotated (readOnlyHint / destructiveHint / openWorldHint) so
 *    clients can auto-approve reads and gate writes.
 *  - Money crosses the boundary as decimal BRL for the model's convenience and is
 *    converted to integer cents immediately (ADR-0002). Outputs carry both.
 *  - stdout is the protocol channel: logs go to stderr only.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { addMonths, monthOf, monthRange, today } from "@/core/dates";
import { formatBRL, toCents } from "@/core/money";
import { suggestPattern } from "@/core/rules";
import type { DB } from "@/db/client";
import { isPluggyConfigured } from "@/lib/env";
import { pluggy } from "@/integrations/pluggy/client";
import { listAccounts, netWorth } from "@/server/accounts";
import { budgetSuggestions, listBudgets, upsertBudget } from "@/server/budgets";
import { addContribution, createGoal, listGoals } from "@/server/goals";
import { accountBreakdown, cashflowSeries, categoryBreakdown, categoryIndex, dashboard, recurringSeries } from "@/server/insights";
import { createRule, listRules } from "@/server/rules";
import { syncAll } from "@/server/sync/pluggy-sync";
import { resolveScope, scopeTree } from "@/server/scope";
import { getTransaction, listTransactions, markReviewed, updateTransaction } from "@/server/transactions";

const brl = (cents: number) => formatBRL(cents);
const month = z.string().regex(/^\d{4}-\d{2}$/).describe("Mês no formato YYYY-MM. Padrão: mês atual.");
const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const scopeArg = z
  .string()
  .optional()
  .describe("Quais contas considerar: 'all' (padrão, consolidado), 'conn:<connectionId>' (uma instituição), 'acc:<accountId>' (uma conta) ou 'manual'. As chaves estão em list_accounts.");
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export function createFinanceServer(db: DB): McpServer {
const server = new McpServer(
  { name: "orca-finance", version: "0.1.0" },
  {
    instructions:
      "Dados financeiros pessoais do usuário (Brasil, BRL), armazenados localmente. " +
      "Comece por get_financial_overview. Valores de entrada em reais (ex.: 1234.56). " +
      "Transferências entre contas e pagamentos de fatura NÃO são despesas; investimentos são poupança. " +
      "Antes de qualquer ferramenta de escrita, mostre ao usuário o que será alterado e peça confirmação.",
  },
);

// ---------------------------------------------------------------- read tools
server.registerTool(
  "get_financial_overview",
  {
    title: "Visão geral do mês",
    description:
      "Resumo do mês: receitas, despesas, investido, taxa de poupança, patrimônio líquido, 'seguro para gastar', análise 50/30/20 com insights, orçamentos e metas em risco, e quantas transações aguardam revisão. Ponto de partida de qualquer análise.",
    inputSchema: { month: month.optional(), scope: scopeArg },
    annotations: READ,
  },
  async ({ month: m, scope: rawScope }) => {
    const scope = resolveScope(db, rawScope);
    const d = dashboard(db, m ?? monthOf(today()), today(), scope);
    return json({
      month: d.month,
      scope: { key: scope.key, label: scope.label, note: scope.kind === "all" ? undefined : "receitas/despesas/categorias/patrimônio são desta seleção; safeToSpend, 50/30/20, orçamentos e metas são sempre consolidados" },
      byAccount: d.accounts.length > 1 ? d.accounts.map((a) => ({ account: a.account.displayName ?? a.account.name, institution: a.connection?.connectorName ?? "manual", income: brl(a.summary.incomeCents), expenses: brl(a.summary.expenseCents) })) : undefined,
      income: brl(d.summary.incomeCents),
      expenses: brl(d.summary.expenseCents),
      invested: brl(d.summary.investedCents),
      net: brl(d.summary.netCents),
      savingsRate: d.summary.savingsRate == null ? null : `${Math.round(d.summary.savingsRate * 100)}%`,
      netWorth: { assets: brl(d.netWorth.assetsCents), creditCardDebt: brl(d.netWorth.liabilitiesCents), net: brl(d.netWorth.netWorthCents) },
      safeToSpend: { value: brl(d.planning.safe.safeToSpendCents), breakdown: d.planning.safe.breakdown.map((b) => `${b.label}: ${brl(b.cents)}`) },
      split503020: d.planning.split.lines.map((l) => ({ group: l.group, actual: `${Math.round(l.actualRatio * 100)}%`, target: `${Math.round(l.targetRatio * 100)}%`, amount: brl(l.actualCents) })),
      insights: d.planning.split.insights,
      topCategories: d.categories.slice(0, 5).map((c) => ({ category: c.name, spent: brl(c.spentCents), share: `${Math.round(c.share * 100)}%`, previousMonth: brl(c.previousCents) })),
      budgetsAtRisk: d.budgets.filter((b) => b.status.health !== "ok").map((b) => ({ category: b.category.name, health: b.status.health, spent: brl(b.spentCents), limit: brl(b.status.availableCents), projected: brl(b.status.projectedCents) })),
      goals: d.goals.map((g) => ({ name: g.goal.name, progress: `${Math.round(g.progress.progressRatio * 100)}%`, health: g.progress.health, requiredMonthly: g.progress.requiredMonthlyCents == null ? null : brl(g.progress.requiredMonthlyCents) })),
      transactionsAwaitingReview: d.reviewCount,
    });
  },
);

server.registerTool(
  "query_transactions",
  {
    title: "Buscar transações",
    description: "Lista transações com filtros. Valores negativos = saídas. Use para investigar um gasto, achar padrões ou revisar lançamentos. Máximo 200 por chamada.",
    inputSchema: {
      month: month.optional(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Data inicial YYYY-MM-DD (ignora month)"),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      search: z.string().max(100).optional().describe("Texto na descrição/estabelecimento/notas"),
      categoryId: z.string().optional().describe("Id da categoria (veja list_categories)"),
      accountId: z.string().optional(),
      scope: scopeArg,
      needsReview: z.boolean().optional().describe("true = só a caixa de revisão"),
      direction: z.enum(["in", "out"]).optional(),
      limit: z.number().int().min(1).max(200).default(50),
    },
    annotations: READ,
  },
  async (args) => {
    const { scope, ...filters } = args;
    const { rows, total } = listTransactions(db, { ...filters, accountIds: resolveScope(db, scope).accountIds, month: args.from || args.to ? undefined : args.month });
    return json({
      total,
      returned: rows.length,
      transactions: rows.map((r) => ({
        id: r.tx.id,
        date: r.tx.date,
        description: r.tx.description,
        raw: r.tx.descriptionRaw !== r.tx.description ? r.tx.descriptionRaw : undefined,
        amount: brl(r.tx.amountCents),
        amountCents: r.tx.amountCents,
        category: r.category?.id ?? null,
        categorySource: r.tx.categorySource,
        account: r.accountName,
        institution: r.institution?.name ?? "manual",
        needsReview: r.tx.needsReview || undefined,
        excluded: r.tx.isExcluded || undefined,
        installment: r.tx.totalInstallments ? `${r.tx.installmentNumber}/${r.tx.totalInstallments}` : undefined,
      })),
    });
  },
);

server.registerTool(
  "spending_by_category",
  {
    title: "Gastos por categoria",
    description: "Gasto líquido por categoria no mês (estornos já descontados), com participação e comparação com o mês anterior. Aceita escopo (uma instituição/conta).",
    inputSchema: { month: month.optional(), scope: scopeArg },
    annotations: READ,
  },
  async ({ month: m, scope }) =>
    json(
      categoryBreakdown(db, m ?? monthOf(today()), resolveScope(db, scope)).map((c) => ({
        categoryId: c.categoryId,
        category: c.name,
        group: c.group,
        spent: brl(c.spentCents),
        share: `${Math.round(c.share * 100)}%`,
        previousMonth: brl(c.previousCents),
        change: c.previousCents ? `${Math.round(((c.spentCents - c.previousCents) / c.previousCents) * 100)}%` : null,
      })),
    ),
);

server.registerTool(
  "cashflow_history",
  {
    title: "Histórico de fluxo de caixa",
    description: "Receitas, despesas, investido e taxa de poupança mês a mês.",
    inputSchema: { months: z.number().int().min(1).max(24).default(6), endMonth: month.optional(), scope: scopeArg },
    annotations: READ,
  },
  async ({ months, endMonth, scope }) =>
    json(
      cashflowSeries(db, endMonth ?? monthOf(today()), months, resolveScope(db, scope)).map((s) => ({
        month: s.month,
        income: brl(s.incomeCents),
        expenses: brl(s.expenseCents),
        invested: brl(s.investedCents),
        net: brl(s.netCents),
        savingsRate: s.savingsRate == null ? null : `${Math.round(s.savingsRate * 100)}%`,
      })),
    ),
);

server.registerTool(
  "get_budgets",
  {
    title: "Orçamentos",
    description: "Status de cada orçamento no mês (gasto, limite com rollover, projeção, valor diário disponível) e sugestões de novos orçamentos a partir do histórico.",
    inputSchema: { month: month.optional() },
    annotations: READ,
  },
  async ({ month: m }) => {
    const target = m ?? monthOf(today());
    return json({
      budgets: listBudgets(db, target).map((b) => ({
        categoryId: b.category.id,
        category: b.category.name,
        health: b.status.health,
        spent: brl(b.spentCents),
        available: brl(b.status.availableCents),
        carryover: b.budget.rollover ? brl(b.carryoverCents) : undefined,
        remaining: brl(b.status.remainingCents),
        projectedEndOfMonth: brl(b.status.projectedCents),
        dailyAllowance: brl(b.status.dailyAllowanceCents),
      })),
      suggestions: budgetSuggestions(db, target).map((s) => ({ categoryId: s.category.id, category: s.category.name, suggested: brl(s.suggestedCents), last3Months: s.history.map(brl) })),
    });
  },
);

server.registerTool(
  "get_goals",
  {
    title: "Metas",
    description: "Metas de economia com progresso, aporte mensal necessário, ritmo atual e previsão de conclusão.",
    inputSchema: {},
    annotations: READ,
  },
  async () =>
    json(
      listGoals(db).map((g) => ({
        id: g.goal.id,
        name: g.goal.name,
        saved: brl(g.savedCents),
        target: brl(g.goal.targetCents),
        progress: `${Math.round(g.progress.progressRatio * 100)}%`,
        targetDate: g.goal.targetDate,
        health: g.progress.health,
        requiredMonthly: g.progress.requiredMonthlyCents == null ? null : brl(g.progress.requiredMonthlyCents),
        currentPace: brl(g.progress.averageMonthlyCents),
        projectedCompletion: g.progress.projectedMonth,
        linkedAccount: g.linkedAccountName,
      })),
    ),
);

server.registerTool(
  "detect_recurring",
  {
    title: "Recorrências",
    description: "Assinaturas, contas fixas e rendas recorrentes detectadas no histórico, com próxima data prevista. Útil para achar assinaturas esquecidas e calcular custo fixo.",
    inputSchema: { includeInactive: z.boolean().default(false), scope: scopeArg },
    annotations: READ,
  },
  async ({ includeInactive, scope }) =>
    json(
      recurringSeries(db, today(), resolveScope(db, scope))
        .filter((s) => includeInactive || s.isActive)
        .map((s) => ({
          label: s.label,
          direction: s.direction,
          cadence: s.cadence,
          averageAmount: brl(s.averageAmountCents),
          nextDate: s.nextDate,
          lastDate: s.lastDate,
          occurrences: s.occurrences,
          confidence: s.confidence,
          active: s.isActive,
          categoryId: s.categoryId,
        })),
    ),
);

server.registerTool(
  "list_categories",
  { title: "Categorias", description: "Taxonomia de categorias (id, nome, tipo, grupo 50/30/20).", inputSchema: {}, annotations: READ },
  async () => json([...categoryIndex(db).values()].map((c) => ({ id: c.id, name: c.name, kind: c.kind, group: c.group }))),
);

server.registerTool(
  "list_accounts",
  {
    title: "Contas e instituições",
    description:
      "Instituições conectadas e suas contas (bancárias, cartões, investimentos, manuais) com saldos, movimento do mês e patrimônio líquido. Traz as chaves de escopo (scope) aceitas pelas outras tools para analisar uma instituição ou conta isolada.",
    inputSchema: {},
    annotations: READ,
  },
  async () => {
    const tree = scopeTree(db);
    const month = accountBreakdown(db, monthOf(today()));
    const flows = new Map(month.map((r) => [r.account.id, r.summary]));
    const acc = (a: (typeof tree.manual)[number]) => ({
      id: a.id,
      scope: a.key,
      name: a.label,
      type: a.type,
      balance: brl(a.type === "CREDIT" ? -a.balanceCents : a.balanceCents),
      monthIncome: brl(flows.get(a.id)?.incomeCents ?? 0),
      monthExpenses: brl(flows.get(a.id)?.expenseCents ?? 0),
    });
    return json({
      netWorth: Object.fromEntries(Object.entries(netWorth(db)).map(([k, v]) => [k, brl(v)])),
      institutions: tree.institutions.map((i) => ({
        connectionId: i.connection.id,
        scope: i.key,
        name: i.brand.label,
        via: i.brand.via ?? undefined,
        status: i.connection.status,
        sandbox: i.connection.isSandbox || undefined,
        accounts: i.accounts.map(acc),
      })),
      manualAccounts: tree.manual.length ? { scope: "manual", accounts: tree.manual.map(acc) } : undefined,
      hiddenAccounts: listAccounts(db, { includeHidden: true }).filter((r) => r.account.isHidden).length || undefined,
    });
  },
);

server.registerTool(
  "list_rules",
  { title: "Regras", description: "Regras de categorização existentes.", inputSchema: {}, annotations: READ },
  async () => json(listRules(db).map(({ rule, categoryName }) => ({ id: rule.id, name: rule.name, when: `${rule.matchType} "${rule.pattern}"`, direction: rule.direction, category: categoryName, rename: rule.setDescription, hide: rule.setExcluded, enabled: rule.enabled, timesApplied: rule.timesApplied }))),
);

// --------------------------------------------------------------- write tools
server.registerTool(
  "categorize_transactions",
  {
    title: "Recategorizar transações",
    description: "Define a categoria de uma ou mais transações (marca como escolha do usuário e tira da caixa de revisão). Confirme com o usuário antes.",
    inputSchema: { ids: z.array(z.string()).min(1).max(200), categoryId: z.string() },
    annotations: { ...WRITE, idempotentHint: true },
  },
  async ({ ids, categoryId }) => {
    if (!categoryIndex(db).has(categoryId)) throw new Error(`Categoria inexistente: ${categoryId}`);
    let changed = 0;
    for (const id of ids) changed += updateTransaction(db, id, { categoryId });
    return json({ changed });
  },
);

server.registerTool(
  "mark_reviewed",
  {
    title: "Marcar como revisadas",
    description: "Remove transações da caixa de revisão sem alterar a categoria.",
    inputSchema: { ids: z.array(z.string()).min(1).max(500) },
    annotations: { ...WRITE, idempotentHint: true },
  },
  async ({ ids }) => json({ changed: markReviewed(db, ids) }),
);

server.registerTool(
  "create_rule",
  {
    title: "Criar regra",
    description:
      "Cria uma regra de categorização e (por padrão) aplica às transações existentes — nunca sobrescreve escolhas manuais. Se `pattern` for omitido e `fromTransactionId` informado, o padrão é sugerido a partir da transação. Confirme com o usuário antes.",
    inputSchema: {
      name: z.string().min(1).max(80),
      pattern: z.string().min(1).max(200).optional(),
      fromTransactionId: z.string().optional(),
      matchType: z.enum(["contains", "equals", "starts_with", "regex"]).default("contains"),
      direction: z.enum(["any", "in", "out"]).optional().describe("Padrão: direção da transação de origem, ou 'any'"),
      setCategoryId: z.string().optional(),
      setDescription: z.string().max(200).optional(),
      hideFromReports: z.boolean().optional(),
      applyToExisting: z.boolean().default(true),
    },
    annotations: WRITE,
  },
  async (a) => {
    let pattern = a.pattern;
    let direction = a.direction;
    if (a.fromTransactionId) {
      const tx = getTransaction(db, a.fromTransactionId);
      if (!tx) throw new Error("Transação não encontrada");
      pattern ??= suggestPattern({ description: tx.descriptionRaw ?? tx.description, merchantName: tx.merchantName });
      // A rule learned from an expense must not recategorize income that happens to match.
      direction ??= tx.amountCents < 0 ? "out" : "in";
    }
    if (!pattern) throw new Error("Informe pattern ou fromTransactionId");
    const r = createRule(
      db,
      { name: a.name, pattern, matchType: a.matchType, direction: direction ?? "any", setCategoryId: a.setCategoryId ?? null, setDescription: a.setDescription ?? null, setExcluded: a.hideFromReports ?? null },
      { applyToExisting: a.applyToExisting },
    );
    return json({ ruleId: r.id, pattern, direction: direction ?? "any", transactionsUpdated: r.changed });
  },
);

server.registerTool(
  "set_budget",
  {
    title: "Definir orçamento",
    description: "Cria ou atualiza o limite mensal de uma categoria de despesa. Valor em reais. Confirme com o usuário antes.",
    inputSchema: { categoryId: z.string(), monthlyLimit: z.number().positive().describe("Limite em reais, ex.: 850.00"), rollover: z.boolean().default(false) },
    annotations: { ...WRITE, idempotentHint: true },
  },
  async ({ categoryId, monthlyLimit, rollover }) => {
    upsertBudget(db, { categoryId, amountCents: toCents(monthlyLimit), rollover });
    return json({ ok: true, categoryId, monthlyLimit: brl(toCents(monthlyLimit)), rollover });
  },
);

server.registerTool(
  "create_goal",
  {
    title: "Criar meta",
    description: "Cria uma meta de economia. Valores em reais. Confirme com o usuário antes.",
    inputSchema: {
      name: z.string().min(1).max(80),
      target: z.number().positive(),
      targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      alreadySaved: z.number().min(0).default(0),
      icon: z.enum(["target", "shield", "plane", "house", "car", "graduation-cap", "laptop", "gift"]).default("target"),
    },
    annotations: WRITE,
  },
  async (a) => {
    const id = createGoal(db, { name: a.name, targetCents: toCents(a.target), targetDate: a.targetDate ?? null, initialCents: toCents(a.alreadySaved), icon: a.icon });
    return json({ id, ...listGoals(db).find((g) => g.goal.id === id)?.progress });
  },
);

server.registerTool(
  "add_goal_contribution",
  {
    title: "Registrar aporte",
    description: "Registra um aporte (positivo) ou retirada (negativo) em reais numa meta.",
    inputSchema: { goalId: z.string(), amount: z.number().refine((v) => v !== 0), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() },
    annotations: WRITE,
  },
  async ({ goalId, amount, date }) => {
    addContribution(db, { goalId, amountCents: toCents(amount), date });
    return json({ ok: true });
  },
);

server.registerTool(
  "sync_bank_data",
  {
    title: "Sincronizar bancos",
    description: "Busca dados novos de todas as conexões Open Finance (Pluggy). Faz chamadas de rede; pode levar alguns segundos.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  async () => {
    if (!isPluggyConfigured()) throw new Error("Pluggy não configurado (.env)");
    return json(await syncAll(db, pluggy(), { trigger: "mcp" }));
  },
);

// ------------------------------------------------------------------ prompts
server.registerPrompt(
  "revisao-mensal",
  {
    title: "Revisão financeira do mês",
    description: "Roteiro de revisão mensal: resultado, categorias que fugiram, orçamentos, metas e 3 ações concretas.",
    argsSchema: { month: z.string().optional() },
  },
  ({ month: m }) => {
    const target = m ?? addMonths(monthOf(today()), -1);
    const r = monthRange(target);
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Faça minha revisão financeira de ${target} (${r.start} a ${r.end}). ` +
              "Use get_financial_overview, spending_by_category, get_budgets, get_goals e detect_recurring. " +
              "Entregue: 1) resultado do mês em 3 linhas; 2) categorias que mais variaram vs. mês anterior e por quê (cite transações); " +
              "3) orçamentos estourados/em risco; 4) metas fora do ritmo; 5) exatamente 3 ações concretas, com valor estimado de economia. " +
              "Não altere nada sem me perguntar.",
          },
        },
      ],
    };
  },
);

return server;
}
