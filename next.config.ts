import type { NextConfig } from "next";

const config: NextConfig = {
  // Self-contained server bundle for the Docker runtime image.
  output: "standalone",
  // Native module: must be required at runtime, never bundled.
  serverExternalPackages: ["better-sqlite3"],
  // Migrations are read from disk at boot; ship them with the standalone output.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  poweredByHeader: false,
  typedRoutes: false,
};

export default config;
