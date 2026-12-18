/**
 * "Which accounts am I looking at?" — the view scope shared by every page and the MCP server.
 *
 * Serialized as a short key so it fits a cookie / URL param:
 *   all            every visible account (consolidated view)
 *   conn:<id>      every visible account of one institution connection (Pluggy item)
 *   acc:<id>       a single account
 *   manual         every manual (non-Open-Finance) account
 */
export type ParsedScope =
  | { kind: "all" }
  | { kind: "manual" }
  | { kind: "connection"; id: string }
  | { kind: "account"; id: string };

const ID = /^[\w-]{1,100}$/;

export function parseScope(raw: string | null | undefined): ParsedScope {
  const value = (raw ?? "").trim();
  if (value === "manual") return { kind: "manual" };
  const [prefix, id] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
  if (prefix === "conn" && ID.test(id)) return { kind: "connection", id };
  if (prefix === "acc" && ID.test(id)) return { kind: "account", id };
  return { kind: "all" };
}

export function scopeKey(scope: ParsedScope): string {
  switch (scope.kind) {
    case "all":
      return "all";
    case "manual":
      return "manual";
    case "connection":
      return `conn:${scope.id}`;
    case "account":
      return `acc:${scope.id}`;
  }
}

/**
 * Restricts a scope's account set further by an explicit account filter (e.g. the
 * "Conta" select on Transações). `null` = no restriction. Never widens the scope.
 */
export function intersectAccounts(scopeIds: readonly string[] | null, filterId: string | undefined): readonly string[] | null {
  if (!filterId) return scopeIds;
  if (scopeIds === null) return [filterId];
  return scopeIds.includes(filterId) ? [filterId] : [];
}
