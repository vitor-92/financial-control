import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { backup, migrateLegacy, restore, verifyBackup } from "./backup.mjs";

const [command, profile, file, flag] = process.argv.slice(2);
const keyRequired = new Set(["backup", "verify", "restore"]);
try {
  if (!profile || !path.isAbsolute(profile)) throw new Error("Informe um perfil absoluto.");
  const database = path.join(profile, "finance.db");
  let key;
  if (keyRequired.has(command)) {
    const encoded = readFileSync(0, "utf8").trim();
    if (!/^[a-f0-9]{64}$/i.test(encoded)) throw new Error("Chave de recuperacao invalida.");
    key = Buffer.from(encoded, "hex");
  }

  switch (command) {
    case "key":
      console.log(randomBytes(32).toString("hex"));
      break;
    case "backup":
      console.log(JSON.stringify(backup(database, file, key)));
      break;
    case "verify":
      verifyBackup(file, key);
      console.log("Backup verificado.");
      break;
    case "restore":
      await restore(file, database, key, flag === "--replace");
      console.log("Backup restaurado.");
      break;
    case "migrate":
      await migrateLegacy(file, database);
      console.log("Banco importado.");
      break;
    case "status": {
      const status = path.join(profile, "last-backup.json");
      console.log(existsSync(status) ? readFileSync(status, "utf8") : "Nenhum backup concluido neste perfil.");
      break;
    }
    default:
      throw new Error("Comando desconhecido.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
