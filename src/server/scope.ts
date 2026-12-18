import { asc, eq } from "drizzle-orm";
import { parseScope, scopeKey } from "@/core/scope";
import type { DB } from "@/db/client";
import { accounts, connections, type Account, type Connection } from "@/db/schema";
import { connectionBrand } from "@/integrations/pluggy/institutions";

/**
 * Resolves a scope key into the concrete set of accounts a view should read.
 * `accountIds: null` means "every visible account" (the consolidated view).
 * Hidden accounts are never part of any scope — hiding an account removes it from reports.
 */
export interface AccountScope {
  key: string;
  kind: "all" | "connection" | "account" | "manual";
  label: string;
  /** Institution name for an account scope, account count for wider scopes. */
  detail: string;
  imageUrl: string | null;
  /** Brand color for the initials logo when there is no image (e.g. banks behind MeuPluggy). */
  color: string | null;
  accountIds: string[] | null;
}

/** What services accept to restrict their reads. Omitted / null = all visible accounts. */
export interface AccountFilter {
  accountIds?: readonly string[] | null;
}

export const ALL_SCOPE: AccountScope = { key: "all", kind: "all", label: "Todas as contas", detail: "visão consolidada", imageUrl: null, color: null, accountIds: null };

const plural = (n: number) => `${n} ${n === 1 ? "conta" : "contas"}`;

export const accountLabel = (a: Pick<Account, "displayName" | "name">) => a.displayName ?? a.name;

export function resolveScope(db: DB, raw: string | null | undefined): AccountScope {
  const parsed = parseScope(raw);
  const visible = db.select().from(accounts).where(eq(accounts.isHidden, false)).all();

  switch (parsed.kind) {
    case "all":
      return { ...ALL_SCOPE, detail: visible.length > 1 ? `${plural(visible.length)} · visão consolidada` : ALL_SCOPE.detail };
    case "manual": {
      const ids = visible.filter((a) => a.source === "manual").map((a) => a.id);
      if (ids.length === 0) return ALL_SCOPE;
      return { key: scopeKey(parsed), kind: "manual", label: "Contas manuais", detail: plural(ids.length), imageUrl: null, color: null, accountIds: ids };
    }
    case "connection": {
      const conn = db.select().from(connections).where(eq(connections.id, parsed.id)).get();
      const ids = visible.filter((a) => a.connectionId === parsed.id).map((a) => a.id);
      if (!conn || ids.length === 0) return ALL_SCOPE;
      const brand = connectionBrand(conn);
      return {
        key: scopeKey(parsed),
        kind: "connection",
        label: brand.label,
        detail: brand.via ? `${plural(ids.length)} · via ${brand.via}` : plural(ids.length),
        imageUrl: brand.imageUrl,
        color: brand.color,
        accountIds: ids,
      };
    }
    case "account": {
      const acc = visible.find((a) => a.id === parsed.id);
      if (!acc) return ALL_SCOPE;
      const conn = acc.connectionId ? db.select().from(connections).where(eq(connections.id, acc.connectionId)).get() : undefined;
      const brand = conn ? connectionBrand(conn) : null;
      return {
        key: scopeKey(parsed),
        kind: "account",
        label: accountLabel(acc),
        detail: brand?.label ?? "Conta manual",
        imageUrl: brand?.imageUrl ?? null,
        color: brand?.color ?? null,
        accountIds: [acc.id],
      };
    }
  }
}

export interface ScopeTreeAccount {
  key: string;
  id: string;
  label: string;
  type: Account["type"];
  number: string | null;
  balanceCents: number;
}

export interface ScopeTreeInstitution {
  key: string;
  connection: Pick<Connection, "id" | "status" | "isSandbox">;
  brand: ReturnType<typeof connectionBrand>;
  accounts: ScopeTreeAccount[];
}

/** Everything the scope switcher can offer, grouped by institution. Hidden accounts are left out. */
export function scopeTree(db: DB) {
  const rows = db
    .select({ account: accounts, connection: connections })
    .from(accounts)
    .leftJoin(connections, eq(connections.id, accounts.connectionId))
    .where(eq(accounts.isHidden, false))
    .orderBy(asc(connections.displayName), asc(connections.connectorName), asc(accounts.type), asc(accounts.name))
    .all();

  const toItem = (a: Account): ScopeTreeAccount => ({
    key: scopeKey({ kind: "account", id: a.id }),
    id: a.id,
    label: accountLabel(a),
    type: a.type,
    number: a.number,
    balanceCents: a.balanceCents,
  });

  const institutions = new Map<string, ScopeTreeInstitution>();
  const manual: ScopeTreeAccount[] = [];
  for (const { account, connection } of rows) {
    if (!connection) {
      manual.push(toItem(account));
      continue;
    }
    const entry = institutions.get(connection.id) ?? {
      key: scopeKey({ kind: "connection", id: connection.id }),
      connection: { id: connection.id, status: connection.status, isSandbox: connection.isSandbox },
      brand: connectionBrand(connection),
      accounts: [],
    };
    entry.accounts.push(toItem(account));
    institutions.set(connection.id, entry);
  }

  const list = [...institutions.values()].sort((a, b) => a.brand.label.localeCompare(b.brand.label, "pt-BR"));
  return { institutions: list, manual, totalAccounts: rows.length };
}

export type ScopeTree = ReturnType<typeof scopeTree>;
