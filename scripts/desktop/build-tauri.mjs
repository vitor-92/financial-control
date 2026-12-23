import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

if (process.platform !== "win32") throw new Error("Build do Tauri requer Windows.");
const endpoint = new URL(process.env.FINANCE_UPDATE_ENDPOINT ||
  "https://github.com/vitor-92/financial-control/releases/latest/download/latest.json");
if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) {
  throw new Error("O endpoint de atualizacao deve ser HTTPS e sem credenciais.");
}
const pubkey = process.env.FINANCE_UPDATE_PUBLIC_KEY?.trim();
const nodeLicense = process.env.FINANCE_NODE_LICENSE_FILE || path.join(path.dirname(process.execPath), "LICENSE");
if (pubkey && !existsSync(nodeLicense)) throw new Error("Informe FINANCE_NODE_LICENSE_FILE para uma distribuicao assinada.");

const run = (entry, args, options = {}) =>
  execFileSync(process.execPath, [entry, ...args], { stdio: "inherit", ...options });

run("node_modules/next/dist/bin/next", ["build"], {
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});
const sidecar = run("scripts/desktop/package.mjs", [], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" }).trim();
if (existsSync(nodeLicense)) cpSync(nodeLicense, path.join(sidecar, "NODE-LICENSE"));
const configuration = path.resolve("dist/tauri-build.json");
writeFileSync(configuration, JSON.stringify({
  bundle: {
    resources: { [path.relative("src-tauri", sidecar).replaceAll(path.sep, "/") + "/"]: "sidecar/" },
    createUpdaterArtifacts: Boolean(pubkey),
  },
  ...(pubkey ? { plugins: { updater: { pubkey, endpoints: [endpoint.href], requireSignedVersion: true } } } : {}),
}, null, 2));
run("node_modules/@tauri-apps/cli/tauri.js", ["build", "--config", configuration, ...process.argv.slice(2)]);

const target = path.resolve("src-tauri/target/release");
if (existsSync(path.join(target, "orca-financas.exe"))) {
  // The packaged installer includes the sidecar. Copy it beside the development executable as well.
  mkdirSync(path.join(target, "sidecar"), { recursive: true });
  const license = path.join(sidecar, "NODE-LICENSE");
  if (!existsSync(license) && pubkey) throw new Error("Aviso de licenca ausente.");
  cpSync(sidecar, path.join(target, "sidecar"), { recursive: true, force: true });
  console.log(path.join(target, "orca-financas.exe"));
}
