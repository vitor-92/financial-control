#!/usr/bin/env node
/**
 * Quality gate: typecheck → lint → test → secret-scan → build [→ docker].
 * Stops at the first failing stage. Exit code 0 = ship it.
 */
import { execSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { containsCardNumber } from "../../../hooks/lib.mjs";

// git prints paths relative to the repo root; run everything from there.
process.chdir(execSync("git rev-parse --show-toplevel", { encoding: "utf8" }).trim());

const withDocker = process.argv.includes("--docker");
const isWin = process.platform === "win32";

function run(label, cmd, args) {
  const t = Date.now();
  // Windows needs a shell to resolve npm.cmd; pass one command string (args are fixed literals here).
  const opts = { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" };
  const r = isWin ? spawnSync([cmd, ...args].join(" "), { ...opts, shell: true }) : spawnSync(cmd, args, opts);
  const secs = ((Date.now() - t) / 1000).toFixed(1);
  if (r.status !== 0) {
    console.log(`✖ ${label} (${secs}s)\n`);
    console.log(`${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-40).join("\n"));
    process.exit(1);
  }
  console.log(`✔ ${label} (${secs}s)`);
}

// Files that contain detector patterns on purpose (the detectors themselves and their contract tests).
const SCAN_ALLOW = new Set([
  ".claude/skills/quality-gate/scripts/gate.mjs",
  ".claude/hooks/prompt-pii-guard.mjs",
  "src/test/hooks.test.ts",
]);

function git(args) {
  return execSync(`git ${args}`, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function secretScan() {
  // What would be committed: tracked changes (diff vs HEAD) + untracked files that .gitignore lets through.
  const changed = git("diff HEAD --name-only").split("\n").filter(Boolean);
  const untracked = git("ls-files --others --exclude-standard").split("\n").filter(Boolean);
  const problems = [];
  for (const f of [...changed, ...untracked]) {
    if (/(^|\/)\.env($|\.(?!example))/.test(f)) problems.push(`arquivo de ambiente seria commitado: ${f}`);
    if (/\.db(-wal|-shm)?$/.test(f)) problems.push(`banco de dados seria commitado: ${f}`);
  }
  const added = [];
  const diff = git("diff HEAD --unified=0 --no-color");
  let current = "";
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ b/")) current = l.slice(6);
    else if (l.startsWith("+") && !l.startsWith("+++") && !SCAN_ALLOW.has(current)) added.push(`${current}: ${l.slice(1)}`);
  }
  for (const f of untracked) {
    // Generated artifacts (lockfile, drizzle snapshots full of UUIDs) and binaries hold no user data.
    if (SCAN_ALLOW.has(f) || /package-lock\.json$|^drizzle\/meta\/|\.(png|jpe?g|ico|woff2?)$/.test(f)) continue;
    let text = "";
    try {
      text = readFileSync(f, "utf8");
    } catch {
      continue;
    }
    if (text.length > 1_000_000 || text.includes("\u0000")) continue;
    for (const l of text.split("\n")) added.push(`${f}: ${l}`);
  }
  const patterns = [
    [/PLUGGY_CLIENT_SECRET\s*=\s*\S{8,}/, "client secret da Pluggy"],
    [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b.*(secret|token|key)/i, "UUID com cara de credencial"],
    [/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/, "CPF"],
    [{ test: containsCardNumber }, "número de cartão"],
    [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/, "JWT/token"],
  ];
  // Report file + kind only: echoing the matched line would leak the very secret we found.
  for (const line of added) {
    const file = line.slice(0, line.indexOf(": "));
    const body = line.slice(file.length + 2);
    for (const [re, what] of patterns) if (re.test(body)) problems.push(`${what} em ${file}`);
  }
  if (problems.length) {
    console.log("✖ secret-scan\n" + problems.map((p) => `  - ${p}`).join("\n"));
    process.exit(1);
  }
  console.log("✔ secret-scan");
}

run("typecheck", "npm", ["run", "--silent", "typecheck"]);
run("lint", "npm", ["run", "--silent", "lint"]);
run("test", "npm", ["run", "--silent", "test"]);
secretScan();
run("build", "npm", ["run", "--silent", "build"]);
if (withDocker) run("docker build", "docker", ["compose", "build", "app"]);
console.log(`\n✅ Gate verde${withDocker ? " (incl. Docker)" : ""} — pronto para revisão/commit.`);
