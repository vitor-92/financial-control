---
name: docker-ops
description: Operação do ambiente Docker do app Finanças - subir, ver logs, rodar CLI/seed/sync no container, dev com hot reload, backup e restauração do volume de dados, e diagnóstico de containers. Use para qualquer tarefa de execução/infra local.
allowed-tools: Bash(docker compose ps*) Bash(docker compose logs *) Bash(docker compose build *) Bash(docker compose up *) Bash(docker compose run --rm cli *) Bash(docker volume ls*)
---
# Operação Docker

Estado atual:
!`docker compose ps --format "table {{.Service}}\t{{.State}}\t{{.Status}}\t{{.Ports}}" 2>&1 || true`

## Topologia (`compose.yaml`)
| Serviço | Alvo do Dockerfile | Para quê |
|---|---|---|
| `app` | `runner` (standalone, não-root, read-only) | app web em :3000, migra o banco no boot |
| `cli` (profile tools) | `tools` | `npm run <script>`: `sync`, `db:seed`, `db:status`, `pluggy:check`, `db:migrate` |
| `mcp` (profile tools) | `tools` | servidor MCP stdio para o Claude (`.mcp.json`) |
| `dev` (profile dev) | `dev` | hot reload em :3001 com o código montado |

Todos compartilham o volume **`finance-data`** (`/app/data/finance.db`): o mesmo banco para app, CLI e MCP.

## Receitas
- Subir/atualizar: `docker compose up -d --build` · saúde: `curl -s localhost:3000/api/health`
- Logs: `docker compose logs -f app`
- Demo: `docker compose run --rm cli db:seed` · limpar demo: `docker compose run --rm cli db:seed -- --clear`
- Sync: `docker compose run --rm cli sync`
- Imagens de ferramentas (antes do primeiro uso do MCP): `docker compose --profile tools build`
- **Backup** (WAL-safe, com o app rodando):
  `docker compose run --rm --entrypoint node cli -e "require('better-sqlite3')('/app/data/finance.db').backup('/app/data/backup.db').then(()=>console.log('ok'))"`
  e depois `docker compose cp app:/app/data/backup.db ./backup-$(date +%F).db`
- **Nunca** rode `docker compose down -v` sem o usuário pedir explicitamente: `-v` apaga o volume com
  todo o histórico financeiro (o hook de segurança pede confirmação).

## Diagnóstico
| Sintoma | Verifique |
|---|---|
| `unhealthy` | `docker compose logs app` — normalmente migração ou permissão no volume |
| `SQLITE_READONLY` | volume criado por outro usuário: `docker compose run --rm --user root cli sh -c "chown -R node:node /app/data"` |
| Pluggy não configurado no container | `.env` na raiz e recriar: `docker compose up -d --force-recreate app` |
| MCP não conecta no Claude Code | `docker compose --profile tools build mcp` e `/mcp` no Claude Code |
