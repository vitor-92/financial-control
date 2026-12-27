#!/usr/bin/env node
/**
 * SessionStart: a compact, privacy-safe snapshot of the project, so agents start oriented instead
 * of spending turns discovering it. Never opens the financial profile: that is what MCP is for.
 */
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readInput, respond } from "./lib.mjs";

await readInput();
const sh = (command) => {
  try {
    return execSync(command, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim();
  } catch {
    return "";
  }
};

const dirty = sh("git status --porcelain").split("\n").filter(Boolean).length;
const lines = [`git: branch ${sh("git rev-parse --abbrev-ref HEAD") || "?"}, ${dirty} arquivo(s) modificado(s)`];
lines.push(`ferramentas: ${sh("rustc --version") || "Rust ausente (instale por rustup.rs)"}, node ${process.version}`);
if (!existsSync("node_modules")) lines.push("dependências da interface ausentes: rode `npm ci`");
if (!existsSync("ui/dist/index.html")) lines.push("interface ainda não gerada: rode `npm run ui:build` antes de compilar a janela");
const server = sh('docker compose ps --format "{{.Service}}={{.State}}"');
if (server) lines.push(`docker: ${server.split("\n").join(", ")}`);

respond({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `Estado do projeto Finanças:\n- ${lines.join("\n- ")}` } });
