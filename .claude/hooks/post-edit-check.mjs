#!/usr/bin/env node
/**
 * PostToolUse (Edit|Write): fast, domain-specific feedback right after an edit.
 *  1. Money-safety heuristics on domain/service/MCP code (floats on amounts).
 *  2. ESLint on the edited file only (seconds, not minutes).
 * Findings are fed back to Claude as a blocking note so it fixes them immediately.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readInput, respond, toPosix } from "./lib.mjs";

const input = await readInput();
const file = toPosix(input.tool_input?.file_path ?? "");
if (!/\.(ts|tsx)$/.test(file) || !existsSync(file)) respond({});

const root = toPosix(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd());
const rel = toPosix(path.relative(root, file));
const issues = [];

if (/^(src\/core|src\/server|mcp)\//.test(rel) && !rel.endsWith(".test.ts")) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    const where = `${rel}:${i + 1}`;
    if (/\b(cents|amount)\w*\b[^;\n]*\.toFixed\(/i.test(line)) issues.push(`${where} toFixed em valor monetário — use centavos inteiros e formatBRL só na exibição.`);
    if (/\*\s*100\b(?![^;\n]*(Math\.round|toCents))/.test(line) && /amount|valor|price|preco/i.test(line))
      issues.push(`${where} "* 100" sem arredondamento — use toCents().`);
    if (/Number\([^)]*\)\s*\/\s*100\b/.test(line) && !/fromCents|format/i.test(line)) issues.push(`${where} divisão por 100 fora da formatação — mantenha centavos.`);
    if (rel.startsWith("src/core/") && /new Date\(\)|Date\.now\(\)/.test(line) && !/=\s*new Date\(\)\)?\s*[:)]/.test(line))
      issues.push(`${where} relógio implícito em src/core — receba \`today\`/\`now\` por parâmetro.`);
  });
}

const eslint = spawnSync("npx", ["--no-install", "eslint", "--no-warn-ignored", "--format", "unix", file], {
  cwd: root,
  encoding: "utf8",
  shell: process.platform === "win32",
  timeout: 60_000,
});
if (eslint.status === 1) issues.push(...eslint.stdout.trim().split("\n").filter(Boolean).slice(0, 15));

if (issues.length) {
  respond({
    decision: "block",
    reason: `Verificação pós-edição encontrou problemas — corrija antes de seguir:\n${issues.map((s) => `- ${s}`).join("\n")}`,
  });
}
respond({});
