# Orca Finanças

Gerenciador de finanças pessoais **local-first** conectado ao **Open Finance Brasil** via
[Pluggy](https://www.pluggy.ai/): orçamentos, metas, recorrências e planejamento 50/30/20 — com um
**copiloto de IA** (Claude via MCP) que trabalha sobre os mesmos números que você vê na tela.

> Seus dados bancários ficam num arquivo SQLite na sua máquina. A única saída de rede é para a Pluggy.

## Destaques

- **Open Finance**: conecte bancos pelo widget oficial da Pluggy; sync incremental e idempotente (API v2 com cursor).
- **Experiência dos apps mais bem avaliados** (Monarch, Copilot, YNAB, Mobills): caixa de revisão, regras de
  categorização, orçamento com rollover e ritmo, metas com projeção, recorrências, "seguro para gastar".
- **Copiloto financeiro**: servidor MCP com 17 tools e um prompt de revisão mensal — pergunte ao Claude
  "onde estou gastando mais que o normal?" ou rode `/financial-review`.
- **Engenharia de agentes**: 8 subagentes especialistas, 10 skills, regras por caminho, hooks de segurança
  testados e um pipeline multiagente `/ship`. Ver [docs/agents.md](docs/agents.md).
- **Tudo em Docker**: app, CLI e servidor MCP compartilhando o mesmo volume de dados.

## Começando (Docker)

```bash
cp .env.example .env            # preencha PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET
docker compose up -d --build    # http://localhost:3000
docker compose run --rm cli db:seed   # opcional: 7 meses de dados de demonstração
```

Conecte um banco em **Contas → Conectar banco**. Para testar sem banco real, use o conector *Sandbox*
(`user-ok` / `password-ok` / MFA `123456`).

| Tarefa | Comando |
|---|---|
| Sincronizar pela CLI | `docker compose run --rm cli sync` |
| Estado do banco (contagens) | `docker compose run --rm cli db:status` |
| Remover dados de demonstração | `docker compose run --rm cli db:seed -- --clear` |
| Dev com hot reload (:3001) | `docker compose --profile dev up dev` |
| Logs | `docker compose logs -f app` |

### Sem Docker
Node ≥ 22: `npm ci && npm run dev` (banco em `./data/finance.db`).

## Copiloto no Claude Code

O `.mcp.json` registra dois servidores:
- **`orca-finance`** — seus dados, via `docker compose run --rm -T mcp` (rode `docker compose --profile tools build` uma vez).
- **`pluggy-docs`** — documentação oficial da Pluggy, usada pelo agente de integração.

Leituras são liberadas; qualquer escrita (regra, orçamento, meta, sync) pede sua confirmação.
Experimente: `/financial-review 2026-11`, `/budget-planner juntar 20 mil até dez/2027`, `/categorization-tuning`.

## Arquitetura

```
src/core          domínio puro e testado (centavos, datas, regras, orçamentos, metas, recorrência, 50/30/20)
src/server        serviços (recebem db por parâmetro) — usados pela UI, pela CLI e pelo MCP
src/integrations  Pluggy: SDK + mapper puro
src/app           Next.js 16 (App Router, Server Components, server actions)
mcp/              servidor MCP (fábrica testável + entrypoint stdio)
.claude/          agentes, skills, regras, hooks, output style
```

Detalhes: [docs/architecture.md](docs/architecture.md) · Produto e benchmark: [docs/product.md](docs/product.md) ·
Decisões: [docs/adr/](docs/adr/).

## Qualidade

```bash
npm run check                                   # typecheck + lint + 102 testes
node .claude/skills/quality-gate/scripts/gate.mjs --docker   # + secret-scan + build + imagem
```

Testes cobrem domínio financeiro, mapper e sync da Pluggy (com cliente falso), o servidor MCP ponta a
ponta (client oficial em memória) e os hooks de segurança.

## Licença
MIT
