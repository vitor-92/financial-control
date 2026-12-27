import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Contract tests for the Claude Code hooks in .claude/hooks. Hooks are the
 * deterministic safety layer of the agent system, so they get tests like any code.
 */
const HOOKS = import.meta.dirname;

function runHook(name, payload) {
  const r = spawnSync(process.execPath, [path.join(HOOKS, name)], { input: JSON.stringify(payload), encoding: "utf8" });
  expect(r.status).toBe(0);
  return JSON.parse(r.stdout || "{}");
}

const bash = (command) => runHook("guard-secrets.mjs", { tool_name: "Bash", tool_input: { command } });
const decision = (out) => out.hookSpecificOutput?.permissionDecision ?? "allow";

describe("guard-secrets (PreToolUse)", () => {
  it.each([
    [".env", "deny"],
    [".env.local", "deny"],
    ["C:\\proj\\.env", "deny"],
    [".env.example", "allow"],
    ["data/finance.db", "deny"],
    ["C:\\Users\\x\\FinancasDados\\keys.dpapi", "deny"],
    ["D:/Backups/financas.orcabackup", "deny"],
    ["crates/core/src/money.rs", "allow"],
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
    ["docker compose -f compose.yaml config", "deny"],
    ["docker inspect financas-gateway", "ask"],
    ["base64 /c/Users/x/AppData/Local/FinancasDados/keys.dpapi", "deny"],
    ["Copy-Item D:/Backups/a.orcabackup .", "deny"],
    ["ls -la /c/Users/x/AppData/Local/FinancasDados", "allow"],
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

describe("post-edit-check (PostToolUse)", () => {
  const edited = (file, content) => {
    const root = mkdtempSync(path.join(tmpdir(), "financas-hook-"));
    try {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      copyFileSync(path.join(HOOKS, "../../rustfmt.toml"), path.join(root, "rustfmt.toml"));
      writeFileSync(path.join(root, file), content);
      const r = spawnSync(process.execPath, [path.join(HOOKS, "post-edit-check.mjs")], {
        input: JSON.stringify({ tool_input: { file_path: path.join(root, file) } }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
        encoding: "utf8",
      });
      return JSON.parse(r.stdout || "{}").reason ?? "";
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  it("stops floats as money and a clock inside the core", () => {
    expect(edited("crates/core/src/x.rs", "pub struct A {\n    pub total_cents: f64,\n}\n")).toContain("use Cents");
    expect(edited("crates/core/src/x.rs", "fn now() -> u64 {\n    SystemTime::now()\n}\n")).toContain("receba `today`");
  });
  it("lets the code that follows the rules through", () => {
    const repo = path.resolve(HOOKS, "../..");
    for (const file of ["crates/core/src/money.rs", "crates/core/src/budgets.rs", "crates/app/src/clock.rs"]) {
      expect(edited(file, readFileSync(path.join(repo, file), "utf8").replaceAll("\r\n", "\n"))).toBe("");
    }
  });
});
