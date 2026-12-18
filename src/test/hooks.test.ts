import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Contract tests for the Claude Code hooks in .claude/hooks. Hooks are the
 * deterministic safety layer of the agent system, so they get tests like any code.
 */
const HOOKS = path.resolve(import.meta.dirname, "../../.claude/hooks");

function runHook(name: string, payload: unknown) {
  const r = spawnSync(process.execPath, [path.join(HOOKS, name)], { input: JSON.stringify(payload), encoding: "utf8" });
  expect(r.status).toBe(0);
  return JSON.parse(r.stdout || "{}") as {
    decision?: string;
    hookSpecificOutput?: { permissionDecision?: string; additionalContext?: string };
  };
}

const bash = (command: string) => runHook("guard-secrets.mjs", { tool_name: "Bash", tool_input: { command } });
const decision = (out: ReturnType<typeof runHook>) => out.hookSpecificOutput?.permissionDecision ?? "allow";

describe("guard-secrets (PreToolUse)", () => {
  it.each([
    [".env", "deny"],
    [".env.local", "deny"],
    ["C:\\proj\\.env", "deny"],
    [".env.example", "allow"],
    ["data/finance.db", "deny"],
    ["src/core/money.ts", "allow"],
  ])("Read %s → %s", (file, expected) => {
    expect(decision(runHook("guard-secrets.mjs", { tool_name: "Read", tool_input: { file_path: file } }))).toBe(expected);
  });

  it.each([
    ["cat .env", "deny"],
    ["cat .env.local", "deny"],
    ["Get-Content .env", "deny"],
    ["cat .env.example", "allow"],
    ["printenv", "deny"],
    ["env | grep PLUGGY", "deny"],
    ["sqlite3 data/finance.db", "deny"],
    ["npm i better-sqlite3", "allow"],
    ["cat > docs/x.md <<'EOF'\nuses better-sqlite3 and reads .env via dotenv\nEOF", "allow"],
    ["docker compose down -v", "ask"],
    ["docker compose down", "allow"],
    ["git add -A", "ask"],
    ["git push origin main", "ask"],
    ["npm run test", "allow"],
  ])("Bash %j → %s", (command, expected) => {
    expect(decision(bash(command))).toBe(expected);
  });
});

describe("prompt-pii-guard (UserPromptSubmit)", () => {
  it("blocks CPF and Luhn-valid card numbers", () => {
    expect(runHook("prompt-pii-guard.mjs", { prompt: "meu cpf é 123.456.789-09" }).decision).toBe("block");
    expect(runHook("prompt-pii-guard.mjs", { prompt: "cartão 4111 1111 1111 1111" }).decision).toBe("block");
  });
  it("lets ordinary financial questions through", () => {
    expect(runHook("prompt-pii-guard.mjs", { prompt: "quanto gastei com mercado em 2026? orçamento de 1500" }).decision).toBeUndefined();
    expect(runHook("prompt-pii-guard.mjs", { prompt: "transação 1234567890123 não bate" }).decision).toBeUndefined();
  });
});
