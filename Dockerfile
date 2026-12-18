# syntax=docker/dockerfile:1.7
#
# Multi-stage build. Targets:
#   runner  → production web app (Next.js standalone, non-root, ~small)   [default]
#   dev     → hot-reload dev server (source bind-mounted by compose)
#   tools   → CLI jobs (sync, seed, migrate) and the MCP server for Claude Code
#
ARG NODE_VERSION=24

# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    TZ=America/Sao_Paulo

# ---------------------------------------------------------------------------
# Full dependency tree. better-sqlite3 is a native addon: toolchain only lives here.
FROM base AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# ---------------------------------------------------------------------------
FROM deps AS dev
ENV NODE_ENV=development
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0"]

# ---------------------------------------------------------------------------
FROM deps AS tools
ENV NODE_ENV=production
COPY . .
RUN mkdir -p /app/data && chown node:node /app/data
USER node
# e.g. `docker compose run --rm cli sync`  →  npm run sync
ENTRYPOINT ["npm", "run", "--silent"]
CMD ["db:migrate"]

# ---------------------------------------------------------------------------
FROM deps AS builder
ENV NODE_ENV=production
COPY . .
RUN npm run build

# ---------------------------------------------------------------------------
FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_PATH=/app/data/finance.db
RUN mkdir -p /app/data && chown node:node /app/data
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/drizzle ./drizzle
USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
