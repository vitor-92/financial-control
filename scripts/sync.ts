/**
 * Pull every Pluggy connection into the local database.
 *   npm run sync                 → all items
 *   npm run sync -- <itemId>...  → only these items
 */
import { db } from "@/db/client";
import { pluggy } from "@/integrations/pluggy/client";
import { syncAll } from "@/server/sync/pluggy-sync";

const itemIds = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const report = await syncAll(db(), pluggy(), { trigger: "cli", itemIds });
for (const line of report.log) console.log(line);
console.log(
  `\n${report.status === "success" ? "✔" : report.status === "partial" ? "⚠" : "✖"} ${report.status}: ` +
    `${report.connectionsSynced} conexões, ${report.accountsSynced} contas, ` +
    `+${report.transactionsCreated} novas, ~${report.transactionsUpdated} atualizadas, -${report.transactionsRemoved} removidas`,
);
process.exit(report.status === "error" ? 1 : 0);
