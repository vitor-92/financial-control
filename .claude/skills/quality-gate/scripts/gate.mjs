#!/usr/bin/env node
/**
 * Quality gate (`npm run check`). Independent checks run at the same time. Exit code 0 = ship it.
 *   --scan     only the secret scan (fast, before every commit)
 *   --window   also drives the real window (Windows)
 *   --docker   also builds the gateway image
 */
import { execSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { containsCardNumber } from "../../../hooks/lib.mjs";

// git prints paths relative to the repo root; run everything from there.
process.chdir(execSync("git rev-parse --show-toplevel", { encoding: "utf8" }).trim());

const flag = (name) => process.argv.includes(name);

/** Resolves to true/false; prints the tail of the output on failure. */
function run(label, command) {
  const t = Date.now();
  return new Promise((resolve) => {
    // Fixed literals only, so a shell (needed for npm.cmd on Windows) is safe here.
    const child = spawn(command, { shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (code) => {
      const secs = ((Date.now() - t) / 1000).toFixed(1);
      console.log(`${code === 0 ? "✔" : "✖"} ${label} (${secs}s)`);
      if (code !== 0) console.log("\n" + output.trim().split("\n").slice(-40).join("\n"));
      resolve(code === 0);
    });
  });
}

async function stage(...checks) {
  const results = await Promise.all(checks.map(([label, command]) => run(label, command)));
  if (results.includes(false)) process.exit(1);
}

// Files that contain detector patterns on purpose (the detectors themselves and their contract tests).
const SCAN_ALLOW = new Set([
  ".claude/skills/quality-gate/scripts/gate.mjs",
  ".claude/hooks/prompt-pii-guard.mjs",
  ".claude/hooks/hooks.test.mjs",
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
    // Lockfiles and binaries hold no user data.
    if (SCAN_ALLOW.has(f) || /package-lock\.json$|Cargo\.lock$|\.(png|jpe?g|ico|woff2?)$/.test(f)) continue;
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

secretScan();
if (flag("--scan")) process.exit(0);
// The interface comes first: the desktop crate embeds it.
await stage(["interface (tipos + build)", "npm run --silent ui:build"], ["lint", "npm run --silent lint"], ["testes de interface e hooks", "npm run --silent test"], ["rustfmt", "cargo fmt --all --check"]);
// Clippy has its own build folder, so it does not wait for the lock held by the tests.
const tests = ["testes Rust", "cargo test --quiet --workspace"];
const window = ["janela de verdade", "npm run --silent desktop:debug && npm run --silent desktop:e2e"];
await Promise.all([
  stage(["clippy", "cargo clippy --quiet --workspace --all-targets --target-dir target/clippy -- -D warnings"]),
  stage(tests).then(() => flag("--window") && stage(window)),
]);
if (flag("--docker")) await stage(["imagem do servidor", "docker compose build"]);
console.log("\n✅ Gate verde: pronto para revisão/commit.");
