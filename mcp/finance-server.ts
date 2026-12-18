/**
 * stdio entrypoint for the Orca Finance MCP server.
 *   local:  npm run mcp:finance
 *   docker: docker compose run --rm -T mcp
 * Registered for Claude Code in .mcp.json.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { db } from "@/db/client";
import { databasePath } from "@/lib/env";
import { createFinanceServer } from "./server";

const server = createFinanceServer(db());
await server.connect(new StdioServerTransport());
// stdout carries the protocol — diagnostics must go to stderr.
console.error(`[orca-finance] MCP server ready · db=${databasePath()}`);
