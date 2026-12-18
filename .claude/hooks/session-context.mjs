#!/usr/bin/env node
/**
 * SessionStart: give every session a compact, privacy-safe snapshot of the
 * project state (git + database counts + docker), so agents start oriented
 * instead of spending turns discovering it. Counts only — never contents.
 */
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readInput, respond } from "./lib.mjs";

await readInput();
const sh = (cmd) => {
  try {
    return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 }).trim();
  } catch {
    return "";
  }
};

const lines = [];
const branch = sh("git rev-parse --abbrev-ref HEAD");
const dirty = sh("git status --porcelain").split("\n").filter(Boolean).length;
lines.push(`git: branch ${branch || "?"}, ${dirty} arquivo(s) modificado(s)`);

if (existsSync("node_modules")) {
  const status = sh("npm run --silent db:status -- --json");
  try {
    const s = JSON.parse(status.split("\n").pop());
    lines.push(
      `banco local: ${s.transactions} transações (${s.dateRange ?? "vazio"}), ${s.connections} conexões, ${s.awaitingReview} aguardando revisão, último sync ${s.lastSync ?? "nunca"}` +
        (s.brokenConnections.length ? ` — ATENÇÃO conexões: ${s.brokenConnections.join("; ")}` : ""),
    );
  } catch {
    lines.push("banco local: indisponível (rode npm install ou use Docker)");
  }
} else {
  lines.push("node_modules ausente: use Docker (`docker compose up -d --build`) ou `npm ci`");
}

const docker = sh('docker compose ps --format "{{.Service}}={{.State}}"');
if (docker) lines.push(`docker: ${docker.split("\n").join(", ")}`);

respond({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `Estado do projeto Orca Finanças:\n- ${lines.join("\n- ")}` } });
