#!/usr/bin/env node
/**
 * PreToolUse guard. Defense in depth on top of `permissions.deny`:
 *  - blocks reading/editing .env files (not .env.example) and raw SQLite files;
 *  - blocks shell commands that would print secrets or dump the database;
 *  - asks before commands that destroy the financial data volume or push code.
 */
import { readInput, respond, toPosix } from "./lib.mjs";

const input = await readInput();
const tool = input.tool_name ?? "";
const ti = input.tool_input ?? {};

const deny = (reason) =>
  respond({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });
const ask = (reason) =>
  respond({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } });

const SECRET_FILE = /(^|\/)\.env(\.(?!example\b)[\w.-]+)?$/i;
const DB_FILE = /\.(db|sqlite)(-wal|-shm)?$|\.dpapi$|\.orcabackup$/i;

if (["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) {
  const p = toPosix(ti.file_path ?? ti.notebook_path ?? "");
  if (SECRET_FILE.test(p)) deny("Arquivos .env contêm credenciais da Pluggy e não podem ser lidos/editados por agentes. Use .env.example como referência.");
  if (DB_FILE.test(p)) deny("Este arquivo guarda os dados bancários do usuário ou a chave deles. Use as tools MCP `financas`.");
}

if (tool === "Grep" || tool === "Glob") {
  const p = toPosix(`${ti.path ?? ""} ${ti.glob ?? ""} ${ti.pattern ?? ""}`);
  if (/\.env\b(?!\.example)/.test(p) && /(^|[\s/])\.env/.test(p)) deny("Busca direcionada a .env bloqueada (credenciais).");
}

if (tool === "Bash" || tool === "PowerShell") {
  const cmd = String(ti.command ?? "");
  // Match per line, so heredoc bodies (docs, code being written) don't trigger false positives.
  const lines = cmd.split(/\r?\n/);
  const readsEnv = /(^|[;&|(]\s*)(cat|type|less|more|head|tail|bat|Get-Content|gc|sed|awk|grep|rg|findstr|strings|xxd|base64|source|\.)(?=\s)[^|;&<>]*?[\s/\\"']\.env(?!\.example)(\.[\w-]+)?(?![\w.])/i;
  if (lines.some((l) => readsEnv.test(l.trim()))) deny("Leitura de .env via shell bloqueada (credenciais).");
  // The profile and the backups, whatever the reader: keys and bank data.
  const readsProfile = /(^|[;&|(]\s*)(cat|type|less|more|head|tail|bat|Get-Content|gc|sed|awk|grep|rg|findstr|strings|xxd|od|base64|cp|copy|Copy-Item|cpi|mv|move|Move-Item)(?=\s)[^|;&<>]*(\.dpapi\b|\.orcabackup\b|FinancasDados\b)/i;
  if (lines.some((l) => readsProfile.test(l.trim()))) deny("O perfil e os backups guardam dados bancários e chaves. Use as tools MCP `financas`.");
  if (lines.some((l) => /docker(-|\s+)compose\b.*\sconfig\b/i.test(l))) deny("`docker compose config` imprime as credenciais do .env.");
  if (lines.some((l) => /docker\s+(container\s+)?inspect\b/i.test(l))) ask("`docker inspect` mostra as variáveis do contêiner, com as credenciais da Pluggy. Confirme.");
  const dumpsEnv = /(^|[;&|(]\s*)(printenv|env|set)\s*($|[|;&>])|Get-ChildItem\s+env:|\$env:PLUGGY|echo\s+.*\$\{?PLUGGY_CLIENT_SECRET/i;
  if (lines.some((l) => dumpsEnv.test(l.trim())))
    deny("Imprimir variáveis de ambiente pode vazar o client secret da Pluggy.");
  // `sqlite3` only in command position — "better-sqlite3" inside a heredoc or doc text is fine.
  if (lines.some((l) => /(^|[;&|(]\s*)sqlite3(\.exe)?(\s|$)/i.test(l.trim())))
    deny("Acesso bruto ao SQLite bloqueado. Use as tools MCP `financas`.");
  if (/git\s+add\s+(-A|--all|\.)(\s|$)/.test(cmd) || /git\s+add\s+.*\.env(?!\.example)/.test(cmd))
    ask("`git add` amplo/de .env: confirme que nenhum segredo ou banco .db entra no commit (o .gitignore cobre, mas confira `git status`).");
  if (/docker\s+compose\s+down\b.*\s-v\b|docker\s+volume\s+(rm|prune)/.test(cmd))
    ask("Isso pode APAGAR o volume finance-data, com o histórico da antiga versão web. Confirme que ele já foi importado no app (docs/importar-da-versao-web.md).");
  if (/git\s+push\b/.test(cmd)) ask("Push para o remoto: confirme branch e conteúdo.");
}

respond({});
