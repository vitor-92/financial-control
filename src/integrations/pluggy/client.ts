import { PluggyClient } from "pluggy-sdk";
import { env, pluggyCredentials } from "@/lib/env";

/**
 * Lazily-created singleton. The SDK handles the API-key lifecycle internally
 * (POST /auth → 2h API key, refreshed on demand), so we never cache keys ourselves.
 */
let client: PluggyClient | undefined;

export function pluggy(): PluggyClient {
  if (!client) {
    client = new PluggyClient({ ...pluggyCredentials(), baseUrl: env().PLUGGY_API_URL });
  }
  return client;
}
