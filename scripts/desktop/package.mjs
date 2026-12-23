import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

if (process.platform !== "win32") throw new Error("Gere o pacote com Node.js para Windows.");

mkdirSync("dist", { recursive: true });
const output = mkdtempSync(path.resolve("dist/.financas-windows-"));
const published = path.join(path.dirname(output), path.basename(output).slice(1));
try {
  cpSync(".next/standalone", output, {
    recursive: true,
    dereference: true,
    filter: (source) => !/^\.env(?:\.|$)/i.test(path.basename(source)),
  });
  cpSync(".next/static", path.join(output, ".next/static"), { recursive: true });
  cpSync("scripts/desktop", path.join(output, "scripts/desktop"), {
    recursive: true,
    filter: (source) => ["desktop", "backup.mjs", "maintenance.mjs", "launch.mjs"].includes(path.basename(source)),
  });
  cpSync("scripts/desktop/Financas.ps1", path.join(output, "Financas.ps1"));
  cpSync("scripts/desktop/Financas.cmd", path.join(output, "Financas.cmd"));
  cpSync(process.execPath, path.join(output, "node.exe"));
  const nodeLicense = path.join(path.dirname(process.execPath), "LICENSE");
  if (existsSync(nodeLicense)) cpSync(nodeLicense, path.join(output, "NODE-LICENSE"));
  cpSync("LICENSE", path.join(output, "LICENSE"));
  renameSync(output, published);
} catch (error) {
  rmSync(output, { recursive: true, force: true });
  throw error;
}
console.log(published);
