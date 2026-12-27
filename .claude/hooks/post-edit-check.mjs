#!/usr/bin/env node
/**
 * PostToolUse (Edit|Write): fast, domain-specific feedback right after an edit.
 *  1. Rust: money and clock heuristics on our crates, then rustfmt on the file.
 *  2. Interface: no arithmetic on amounts, then ESLint on the file.
 * Findings are fed back to Claude as a blocking note so it fixes them immediately.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readInput, respond, toPosix } from "./lib.mjs";

const input = await readInput();
const file = toPosix(input.tool_input?.file_path ?? "");
if (!/\.(rs|tsx?)$/.test(file) || !existsSync(file)) respond({});

const root = toPosix(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd());
const rel = toPosix(path.relative(root, path.resolve(root, file)));
const issues = [];

function check(rules) {
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    for (const [pattern, message] of rules) if (pattern.test(line)) issues.push(`${rel}:${i + 1} ${message}`);
  });
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", shell: process.platform === "win32", timeout: 60_000 });
  if (result.status === 1) issues.push(...`${result.stdout}${result.stderr}`.trim().split("\n").filter(Boolean).slice(0, 15));
}

if (/^crates\/(core|app|mcp|gateway)\/src\/.*\.rs$/.test(rel) || /^src-tauri\/src\//.test(rel)) {
  check([
    ...(rel.endsWith("core/src/money.rs")
      ? []
      : [[/\b(cents|amount|valor)\w*\b[^;]*(\* ?100\.0|\/ ?100\.0)/i, "conversão de dinheiro fora de money.rs: use to_cents/parse_brl na entrada e format_brl na exibição."]]),
    ...(rel.startsWith("crates/core/") ? [[/\b(SystemTime|Instant|Timestamp|Zoned)::now\(/, "relógio dentro do core: receba `today` por parâmetro."], [/\bstd::(fs|net|env)\b/, "IO dentro do core: leve para crates/app."]] : []),
    [/\bf(32|64)\b[^;]*_cents\s*:/, "campo de dinheiro em ponto flutuante: use Cents."],
    [/_cents\s*:\s*(Option<)?f(32|64)\b/, "campo de dinheiro em ponto flutuante: use Cents."],
  ]);
  run("rustfmt", ["--check", "--edition", "2024", `"${file}"`]);
}

if (/^ui\/src\/.*\.tsx?$/.test(rel)) {
  if (!/lib\/format(\.test)?\.ts$/.test(rel)) check([[/\bCents\b[^;]*(\/ ?100\b|\.toFixed\()/, "conta com dinheiro na interface: use <Money> ou formatBRL; números vêm prontos do Rust."]]);
  run("npx", ["--no-install", "eslint", "--no-warn-ignored", `"${file}"`]);
}

if (issues.length) {
  respond({
    decision: "block",
    reason: `Verificação pós-edição encontrou problemas — corrija antes de seguir:\n${issues.map((s) => `- ${s}`).join("\n")}`,
  });
}
respond({});
