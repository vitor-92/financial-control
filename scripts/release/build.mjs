/**
 * Builds the Windows installer: `npm run desktop:build`.
 * With FINANCE_UPDATE_PUBLIC_KEY (and Tauri's TAURI_SIGNING_PRIVATE_KEY) the result also updates
 * itself; without it the updater stays off, which is right for a local build.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const endpoint = new URL(process.env.FINANCE_UPDATE_ENDPOINT || "https://github.com/vitor-92/financial-control/releases/latest/download/latest.json");
if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) throw new Error("O endereço de atualização deve ser HTTPS e sem credenciais.");

const pubkey = process.env.FINANCE_UPDATE_PUBLIC_KEY?.trim();
const extra = pubkey ? { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey, endpoints: [endpoint.href], requireSignedVersion: true } } } : {};
mkdirSync("dist", { recursive: true });
writeFileSync("dist/tauri-build.json", JSON.stringify(extra, null, 2));

execFileSync(process.execPath, ["node_modules/@tauri-apps/cli/tauri.js", "build", "--config", "dist/tauri-build.json", ...process.argv.slice(2)], { stdio: "inherit" });
