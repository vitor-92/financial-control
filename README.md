# Finanças

Gerenciador de finanças pessoais **local-first** para contas, lançamentos, orçamentos, metas, recorrências e planejamento 50/30/20. Os dados ficam no SQLite da sua máquina. A integração web com [Pluggy](https://www.pluggy.ai/) e o assistente Anthropic são opcionais e começam desativados. Veja o [guia Windows](docs/windows-offline.md) e a [política de serviços remotos](docs/local-first.md).

## Destaques

- **Várias instituições**: "Conectar instituição" pergunta *qual* (busca, populares, já conectadas) e abre o
  widget oficial da Pluggy direto nela. Bancos reais de graça via **MeuPluggy** (uma conexão por banco).
- **Tudo junto ou uma conta por vez**: o seletor **Visualizando** (barra lateral) filtra visão geral,
  transações, relatórios e recorrentes por instituição ou conta; orçamentos e metas seguem consolidados.
- **Experiência dos apps mais bem avaliados** (Monarch, Copilot, YNAB, Mobills): caixa de revisão, regras de
  categorização, orçamento com rollover e ritmo, metas com projeção, recorrências, "seguro para gastar".
- **Categorizar com IA**: escreva "todas as saídas de R$ 2.600 são financiamento" — o app mostra quais
  transações mudam, aplica após sua confirmação e cria a regra para as próximas. Só o texto digitado e a
  lista de categorias vão para o Claude; nenhuma transação sai da máquina ([ADR-0007](docs/adr/0007-llm-categorization-assistant.md)).
- **Categorias suas**: crie, renomeie, recolora e mude o grupo (50/30/20) em **Categorias**.
- **Sync incremental e idempotente** (API v2 com cursor): nunca sobrescreve suas categorias, notas e exclusões.
- **Copiloto financeiro**: servidor MCP com 17 tools (com escopo por conta) e um prompt de revisão mensal —
  pergunte ao Claude "onde estou gastando mais que o normal no cartão?" ou rode `/financial-review`.
- **Engenharia de agentes**: 8 subagentes especialistas, 10 skills, regras por caminho, hooks de segurança
  testados e um pipeline multiagente `/ship`. Ver [docs/agents.md](docs/agents.md).
- **Tudo em Docker**: app, CLI e servidor MCP compartilhando o mesmo volume de dados.

## Começando (Docker)

```bash
docker compose up -d --build    # http://localhost:3000
docker compose run --rm cli db:seed   # opcional: 7 meses de dados de demonstração
```

### Conectando suas instituições

Para usar Open Finance no modo web, configure `FINANCE_ENABLE_PLUGGY=true`, `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` no `.env` e reinicie o servidor. Em **Contas → Conectar instituição**, escolha uma das opções:

| Quero… | Como |
|---|---|
| Testar sem banco real | **Pluggy Bank** (sandbox): `user-ok` / `password-ok` / código `123456` |
| Meus bancos reais (uso pessoal, grátis) | **MeuPluggy** — passos abaixo |
| Bancos diretos (Nubank, Itaú…) no seletor | exige plano de produção na Pluggy; aparecem sozinhos quando liberados |

**MeuPluggy** (uma vez): conecte seus bancos em [meu.pluggy.ai](https://meu.pluggy.ai) → no
[Dashboard](https://dashboard.pluggy.ai), com a **mesma conta**, ative *MeuPluggy* em
**Dados Financeiros → Customização → Conectores** (aba Direct Connectors). Depois, no app, autorize
**um banco por vez** — em Contas há o atalho *"Adicionar outro banco do MeuPluggy"*. Cada banco vira uma
instituição com o próprio nome (ex.: "Nubank · via MeuPluggy"); renomeie pelo lápis se quiser.
O Meu Pluggy atualiza os dados a cada 24 h; a autorização vale 1 ano.

### Comandos úteis

| Tarefa | Comando |
|---|---|
| Sincronizar pela CLI | `docker compose run --rm cli sync` |
| Estado do banco (só contagens) | `docker compose run --rm cli db:status` |
| Remover dados de demonstração | `docker compose run --rm cli db:seed -- --clear` |
| Dev com hot reload (:3001) | `docker compose --profile dev up dev` |
| Logs | `docker compose logs -f app` |
| Parar | `docker compose stop app` |

Backup e restauração do volume: skill `docker-ops` (`.claude/skills/docker-ops/SKILL.md`).

### Sem Docker
Node ≥ 22: `npm ci && npm run dev` (banco em `./data/finance.db`).

## Copiloto no Claude Code

O `.mcp.json` registra o servidor local **`orca-finance`**, via `docker compose run --rm -T mcp`. Rode `docker compose --profile tools build` antes de conectar o cliente. Quando você usa uma ferramenta, o cliente MCP recebe o resultado e pode enviá-lo ao provedor de IA que você configurou.

Leituras são liberadas; qualquer escrita (regra, orçamento, meta, sync) pede sua confirmação. As tools de
leitura aceitam `scope` (`conn:<id>`, `acc:<id>`, `manual`) — as chaves vêm de `list_accounts`.
Experimente: `/financial-review 2026-11`, `/budget-planner juntar 20 mil até dez/2027`, `/categorization-tuning`.

## Problemas comuns

| Sintoma | Causa / solução |
|---|---|
| Widget: *"conector 200 não está disponível"* | MeuPluggy desativado no Dashboard — veja os passos acima |
| MeuPluggy: *"Nenhuma conta disponível para compartilhar"* | conecte o banco primeiro em meu.pluggy.ai |
| Só aparecem instituições "Pluggy Bank" | plano de teste: use MeuPluggy para bancos reais |
| App fora do ar e `docker` sem resposta | Docker Desktop/WSL caiu (ex.: atualização do WSL). Reabra o Docker Desktop; se `wsl --version` falhar, rode `wsl --update` como administrador |
| Conexão com "Erro de login" | consentimento expirou — **Reconectar** no cartão da instituição |
| "Categorizar com IA" indisponível no modo web | defina `FINANCE_ENABLE_ANTHROPIC=true` e `ANTHROPIC_API_KEY` no `.env` e recrie o app: `docker compose up -d app` |

## Arquitetura

```
src/core          domínio puro e testado (centavos, datas, regras, orçamentos, metas, recorrência, 50/30/20, escopo)
src/server        serviços (recebem db por parâmetro) — usados pela UI, pela CLI e pelo MCP
src/integrations  Pluggy (SDK + mappers puros) e Anthropic (interpretador do assistente de categorização)
src/app           Next.js 16 (App Router, Server Components, server actions)
mcp/              servidor MCP (fábrica testável + entrypoint stdio)
.claude/          agentes, skills, regras, hooks, output style
```

Detalhes: [docs/architecture.md](docs/architecture.md) · Produto e benchmark: [docs/product.md](docs/product.md) ·
Decisões (ADR 0001–0007): [docs/adr/](docs/adr/).

## Qualidade

```bash
npm run check                                                # typecheck + lint + 174 testes
node .claude/skills/quality-gate/scripts/gate.mjs --docker   # + secret-scan + build + imagem
```

Testes cobrem domínio financeiro, mapper/catálogo/sync da Pluggy (com cliente falso, inclusive MeuPluggy),
escopo por conta (a soma das partes bate com o consolidado), o servidor MCP ponta a ponta (client oficial em
memória) e os hooks de segurança.

## Licença
MIT

## Aplicativo Windows offline

Para gerar e testar o pacote portátil, veja [Finanças no Windows](docs/windows-offline.md). O guia inclui migração do banco local, backups criptografados, restauração e os cenários de validação.
