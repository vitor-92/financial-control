# Arquitetura

```
             ┌──────────── Browser ────────────┐
             │ Next.js pages (RSC) + widget     │
             │ Pluggy Connect (connect token)   │
             └──────────────┬──────────────────┘
                            │ server actions / /api
┌──────────── Claude ───────┼──────────────────────────────┐
│ Claude Code / Desktop     │                              │
│  └─ MCP stdio ──▶ mcp/server.ts                          │
└───────────────────────────┼──────────────────────────────┘
                            ▼
                 src/server  (serviços: IO + orquestração)
                   │      │                 │
                   ▼      ▼                 ▼
            src/core   src/db (Drizzle)   src/integrations/pluggy ──HTTPS──▶ api.pluggy.ai
            (puro)     SQLite WAL file
```

## Camadas
| Camada | Responsabilidade | Pode importar |
|---|---|---|
| `src/core` | Regras financeiras puras e determinísticas | nada (só tipos de `db/schema`) |
| `src/db` | Schema, migrações, conexão, seed de sistema | `core` (catálogo de categorias) |
| `src/integrations/pluggy` | Cliente do SDK + mapper puro | `core`, tipos de `db` |
| `src/server` | Casos de uso: consultas, comandos, sync, read models | `core`, `db`, `integrations` |
| `src/app`, `mcp`, `scripts` | Adaptadores (HTTP/UI, MCP, CLI) | `server` (e `core` para formatação) |

Todo serviço recebe `db: DB` como primeiro parâmetro: produção usa o singleton, testes usam
`openDatabase(":memory:")` — o mesmo schema e as mesmas migrações, sem mocks.

## Fluxo de dados bancários
1. Usuário clica **Conectar instituição** → escolhe no catálogo (`GET /api/pluggy/connectors`) → `POST /api/pluggy/connect-token` (servidor usa client secret) → token 30 min.
2. Widget Pluggy coleta consentimento → `onSuccess(item)` → `POST /api/pluggy/items` → `syncAll({ itemIds })`.
3. `syncAll`: upsert de items/contas; por conta, `fetchAllTransactions(dateFrom = último dia − sobreposição)`;
   transações novas passam por `categorize()` (regras → mapa Pluggy → padrão); existentes recebem só campos
   do provedor; PENDING órfãos na janela são removidos. Cada execução grava um `sync_runs`.

## Execução (Docker)
`Dockerfile` multi-stage → `runner` (Next standalone, não-root, FS read-only, healthcheck em `/api/health`),
`tools` (CLI e MCP com tsx), `dev` (hot reload). O volume `finance-data` é compartilhado por app, CLI e MCP
— os três processos rodam no mesmo kernel, o que mantém o modo WAL do SQLite seguro.
Fora do Docker, o banco padrão é `./data/finance.db` (`DATABASE_PATH`).

## Decisões
Ver `docs/adr/`. Principais: SQLite local-first (0001), dinheiro em centavos (0002), sync por cursor v2
idempotente (0003), MCP sobre a camada de serviços (0004), sistema de agentes (0005),
várias instituições e escopo de visualização (0006), assistente de categorização com LLM (0007).
