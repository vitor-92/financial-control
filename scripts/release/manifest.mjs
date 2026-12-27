import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [version, repository, bundle] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[\w.-]+\/[\w.-]+$/.test(repository) || !bundle) {
  throw new Error("Uso: node scripts/release/manifest.mjs <versão> <dono/repo> <pasta NSIS>");
}

const installers = readdirSync(bundle).filter((name) => name.endsWith(".exe"));
if (installers.length !== 1) throw new Error("Esperava exatamente um instalador NSIS.");
const installer = path.join(bundle, installers[0]);
const signature = readFileSync(installer + ".sig", "utf8").trim();
if (!signature) throw new Error("Assinatura do atualizador ausente.");

const destination = "dist/release";
const asset = `Financas_${version}_x64-setup.exe`;
mkdirSync(destination, { recursive: true });
copyFileSync(installer, path.join(destination, asset));
copyFileSync(installer + ".sig", path.join(destination, asset + ".sig"));
writeFileSync(path.join(destination, "latest.json"), JSON.stringify({
  version,
  platforms: {
    "windows-x86_64": {
      signature,
      url: `https://github.com/${repository}/releases/download/app-v${version}/${asset}`,
    },
  },
}, null, 2) + "\n");
