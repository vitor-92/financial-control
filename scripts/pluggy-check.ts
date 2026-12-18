/**
 * Smoke-test the Pluggy credentials without touching the local database.
 *   npm run pluggy:check            → auth + items + category count
 *   npm run pluggy:check -- --categories   → also print the full category tree
 * Never prints secrets.
 */
import { pluggy } from "@/integrations/pluggy/client";

async function main() {
  const client = pluggy();
  const items = await client.fetchAllItems();
  console.log(`✔ Authenticated with Pluggy. Items (connections): ${items.length}`);
  for (const item of items) {
    console.log(`  • ${item.connector.name} [${item.id}] status=${item.status} lastUpdatedAt=${item.lastUpdatedAt ?? "never"}`);
  }
  const categories = await client.fetchCategories();
  console.log(`✔ Categories available: ${categories.results.length}`);
  if (process.argv.includes("--categories")) {
    for (const c of categories.results) {
      console.log(`${c.id}\t${c.parentId ?? "-"}\t${c.description}\t${c.parentDescription ?? ""}`);
    }
  }
}

main().catch((err) => {
  console.error("✖ Pluggy check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
