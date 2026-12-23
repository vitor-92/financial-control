/** Shapes answered by `crates/app/src/api.rs` (serde, camelCase). */

export type AccountType = "BANK" | "CREDIT" | "INVESTMENT" | "CASH";
export type CategoryGroup = "renda" | "essencial" | "estilo" | "financeiro" | "transferencia";
export type CategoryKind = "income" | "expense" | "transfer";
export type Direction = "any" | "in" | "out";
export type BudgetHealth = "ok" | "atencao" | "estourado";
export type GoalHealth = "concluida" | "no-ritmo" | "atrasada" | "sem-prazo" | "sem-aportes";

export interface Account {
  id: string;
  name: string;
  displayName: string | null;
  type: AccountType;
  number: string | null;
  balanceCents: number;
  creditLimitCents: number | null;
  isHidden: boolean;
}

export interface Connection {
  id: string;
  connectorId: number;
  connectorName: string;
  isSandbox: boolean;
  status: string;
  errorMessage: string | null;
  lastUpdatedAt: string | null;
  consentExpiresAt: string | null;
}

export interface Brand {
  label: string;
  imageUrl: string | null;
  color: string | null;
  via: string | null;
}

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  group: CategoryGroup;
  icon: string;
  color: string;
  isSystem: boolean;
}

export interface Summary {
  incomeCents: number;
  expenseCents: number;
  investedCents: number;
  netCents: number;
  savingsRate: number | null;
}

export type MonthSummary = Summary & { month: string };

export interface AccountBreakdownRow {
  account: Account;
  connection: Connection | null;
  brand: Brand | null;
  summary: Summary;
}

export interface CategorySpending {
  categoryId: string;
  name: string;
  color: string;
  icon: string;
  spentCents: number;
  share: number;
  previousCents: number;
}

export interface BudgetView {
  budget: { id: string; amountCents: number; rollover: boolean };
  category: Category;
  spentCents: number;
  carryoverCents: number;
  status: {
    availableCents: number;
    remainingCents: number;
    projectedCents: number;
    dailyAllowanceCents: number;
    usedRatio: number;
    elapsedRatio: number;
    health: BudgetHealth;
  };
}

export interface GoalView {
  goal: { id: string; name: string; icon: string; color: string; targetCents: number; targetDate: string | null };
  savedCents: number;
  linkedAccountName: string | null;
  progress: {
    progressRatio: number;
    monthsLeft: number | null;
    requiredMonthlyCents: number | null;
    averageMonthlyCents: number;
    projectedMonth: string | null;
    health: GoalHealth;
  };
}

export interface RecurringSeries {
  key: string;
  label: string;
  categoryId: string | null;
  direction: "in" | "out";
  cadence: string;
  averageAmountCents: number;
  occurrences: number;
  lastDate: string;
  nextDate: string;
  confidence: number;
  isActive: boolean;
}

export interface Planning {
  split: {
    lines: { group: "essencial" | "estilo" | "financeiro"; actualCents: number; targetCents: number; actualRatio: number; targetRatio: number; deltaCents: number }[];
    insights: string[];
  };
  safe: { safeToSpendCents: number; breakdown: { label: string; cents: number }[] };
  upcoming: RecurringSeries[];
  fixedMonthlyCents: number;
  reserve: { targetCents: number; monthlyBaseCents: number };
  unseenCardCents: number;
  averageIncomeCents: number;
  expectedIncomeSettingCents: number;
  lifestyleExcessCents: number;
  monthlySavingsCents: number;
  monthsToReserve: number | null;
}

export interface NetWorth {
  assetsCents: number;
  liabilitiesCents: number;
  netWorthCents: number;
}

export interface AccountScope {
  key: string;
  kind: "all" | "manual" | "connection" | "account";
  label: string;
  detail: string;
  imageUrl: string | null;
  color: string | null;
  accountIds: string[] | null;
}

export interface ScopeTreeAccount {
  key: string;
  id: string;
  label: string;
  type: AccountType;
  number: string | null;
  balanceCents: number;
}

export interface ScopeTree {
  institutions: { key: string; connection: Connection; brand: Brand; accounts: ScopeTreeAccount[] }[];
  manual: ScopeTreeAccount[];
  totalAccounts: number;
}

export interface TransactionRow {
  tx: {
    id: string;
    date: string;
    description: string;
    descriptionRaw: string | null;
    amountCents: number;
    status: "PENDING" | "POSTED";
    categoryId: string | null;
    isExcluded: boolean;
    needsReview: boolean;
    installmentNumber: number | null;
    totalInstallments: number | null;
  };
  accountName: string;
  category: Category | null;
  institution: { name: string; imageUrl: string | null; color: string | null } | null;
}

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  matchType: "contains" | "equals" | "starts_with" | "regex";
  pattern: string;
  direction: Direction;
  minAmountCents: number | null;
  maxAmountCents: number | null;
  setDescription: string | null;
  setExcluded: boolean | null;
  timesApplied: number;
}

export interface SyncRun {
  id: string;
  startedAt: string;
  status: "running" | "success" | "partial" | "error";
  trigger: "manual" | "cli" | "connect" | "mcp";
  transactionsCreated: number;
  transactionsUpdated: number;
  transactionsRemoved: number;
}

export interface CategorizationPlan {
  command: { summary: string; applyToFuture: boolean } & Record<string, unknown>;
  preview: {
    total: number;
    volumeCents: number;
    targetName: string;
    targetIsNew: boolean;
    manuallyCategorized: number;
    sample: { id: string; date: string; description: string; amountCents: number; categoryName: string | null }[];
  };
}

export interface BankOption {
  id: number;
  name: string;
  imageUrl: string | null;
  primaryColor: string | null;
  isOpenFinance: boolean;
  isSandbox: boolean;
  health: string;
  isBeta: boolean;
}

export interface BankCatalog {
  groups: { section: string; label: string; banks: BankOption[] }[];
  connected: number[];
  /** Only test institutions and the aggregator: the Pluggy plan has no direct banks. */
  limited: boolean;
}

export interface BackupStatus {
  schedule: { folder: string | null; everyDays: number; keep: number };
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface BackupFile {
  path: string;
  name: string;
  bytes: number;
}

export interface BackupSummary {
  counts: Record<string, number>;
  lastTransaction: string | null;
}

export interface Shell {
  today: string;
  tree: ScopeTree;
  scope: AccountScope;
  reviewCount: number;
  lastSync: SyncRun | null;
  bankConfigured: boolean;
  includeSandbox: boolean;
  assistantReady: boolean;
  hasData: boolean;
  hasDemo: boolean;
  backup: BackupStatus;
}

export interface Screens {
  shell: Shell;
  overview: {
    month: string;
    summary: Summary;
    series: MonthSummary[];
    categories: CategorySpending[];
    netWorth: NetWorth;
    accounts: AccountBreakdownRow[];
    reviewCount: number;
    budgets: BudgetView[];
    goals: GoalView[];
    planning: Planning;
  };
  transactions: { page: { rows: TransactionRow[]; total: number; netCents: number }; categories: Category[] };
  budgets: {
    budgets: BudgetView[];
    spentCents: number;
    availableCents: number;
    suggestions: { category: Category; suggestedCents: number }[];
    categories: Category[];
  };
  goals: { goals: GoalView[]; monthlyNeedCents: number; accounts: { account: Account }[] };
  planning: Planning;
  recurring: { series: RecurringSeries[]; fixedMonthlyCents: number; subscriptionsMonthlyCents: number; categories: Category[] };
  rules: { rules: { rule: Rule; categoryName: string | null }[]; categories: Category[] };
  reports: {
    series: MonthSummary[];
    incomeCents: number;
    expenseCents: number;
    investedCents: number;
    categories: CategorySpending[];
    accounts: AccountBreakdownRow[];
  };
  accounts: {
    connections: { connection: Connection; brand: Brand; broken: boolean; aggregator: boolean; accounts: Account[]; netCents: number }[];
    manual: Account[];
    manualNetCents: number;
    netWorth: NetWorth;
    runs: SyncRun[];
  };
  categories: (Category & { transactionCount: number })[];
  settings: {
    bank: { mode: "direct" | "gateway" | null; hint: string | null; includeSandbox: boolean };
    assistant: { provider: "claudeCode" | "api" | "off"; claudeCodeFound: boolean };
    backup: BackupStatus;
    backups: BackupFile[];
    localBackups: BackupFile[];
    hasData: boolean;
    mcpCommand: string | null;
  };
}

export const accountLabel = (account: Pick<Account, "name" | "displayName">) => account.displayName ?? account.name;

export const GROUP_LABELS: Record<CategoryGroup, string> = {
  renda: "Renda",
  essencial: "Essenciais",
  estilo: "Estilo de vida",
  financeiro: "Poupança e dívidas",
  transferencia: "Transferências",
};
