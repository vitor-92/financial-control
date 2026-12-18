import type { PluggyClient } from "pluggy-sdk";
import { mapConnector, type BankOption } from "@/integrations/pluggy/connectors";

/**
 * Institution catalogue, cached in memory. The list is public metadata that changes rarely;
 * caching keeps the picker instant and avoids hitting Pluggy on every dialog open.
 */
const TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; data: BankOption[] }>();

export async function listBankOptions(client: PluggyClient, opts: { includeSandbox: boolean; now?: number }): Promise<BankOption[]> {
  const key = opts.includeSandbox ? "with-sandbox" : "real-only";
  const now = opts.now ?? Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.data;

  const res = await client.fetchConnectors({ countries: ["BR"], sandbox: opts.includeSandbox });
  // Offline institutions stay in the list (shown disabled) so the user understands why they cannot pick them.
  const data = res.results.map(mapConnector);
  cache.set(key, { at: now, data });
  return data;
}

export function clearBankOptionsCache() {
  cache.clear();
}
