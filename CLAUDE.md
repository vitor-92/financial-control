# Finanças — guia para agentes

Gerenciador de finanças pessoais **local-first**: puxa contas e transações do Open Finance via
**Pluggy**, guarda tudo num SQLite local e entrega orçamentos, metas, recorrências e planejamento
50/30/20. A mesma camada de serviços alimenta a UI web e um **servidor MCP**, então o Claude pode
atuar como copiloto financeiro sobre os dados reais do usuário.

Produto e benchmark: @docs/product.md · Arquitetura: @docs/architecture.md · Sistema de agentes: @docs/agents.md

## Comandos

| Objetivo | Comando |
|---|---|
| Subir tudo (Docker, porta 3000) | `docker compose up -d --build` |
| Dados de demonstração / sync no Docker | `docker compose run --rm cli db:seed` · `docker compose run --rm cli sync` |
| Dev com hot reload (Docker, porta 3001) | `docker compose --profile dev up dev` |
| Dev local sem Docker | `npm run dev` |
| Gate de qualidade (rode antes de dizer "pronto") | `npm run check` (typecheck + lint + testes) |
| Testes de um arquivo | `npx vitest run src/core/budgets.test.ts` |
| Nova migração após editar `src/db/schema.ts` | `npm run db:generate -- --name <descricao>` |
| Estado do banco (só contagens) | `npm run db:status` |
| Credenciais Pluggy OK? | `npm run pluggy:check` |

## Mapa do código

```
src/core/          Domínio PURO (sem IO): money, dates, rules, budgets, goals, recurring, cashflow, planner
src/db/            Schema Drizzle + cliente SQLite (migra e semeia categorias no boot)
src/integrations/  Pluggy: cliente + mapper puro (sinais, datas, cartão)
src/server/        Serviços de aplicação (IO): recebem `db: DB` por parâmetro → testáveis com :memory:
src/app/           Next.js App Router: páginas (Server Components), actions.ts, rotas /api
src/components/    UI (ui/ = primitivas, app/ = componentes de feature, layout/)
mcp/               Servidor MCP (server.ts = fábrica testável, finance-server.ts = stdio)
scripts/           CLIs: migrate, sync, seed-demo, db-status, pluggy-check
drizzle/           Migrações SQL geradas — nunca edite à mão
```

Fluxo de dependência é **unidirecional**: `app|mcp|scripts → server → core`, `server → db|integrations`.
`core/` não importa nada de `db/`, `server/` ou Next (só tipos de `db/schema`).

## Regras de ouro (não negociáveis)

1. **Dinheiro é inteiro em centavos** (`*_cents`, `Cents`). Floats só nas bordas, convertidos com
   `toCents`/`parseBRL` de `src/core/money.ts`. Sinal: negativo = saiu dinheiro. → ADR-0002
2. **Datas são strings `YYYY-MM-DD`** no calendário local. Converta timestamps só com `toLocalDate`.
3. **Escolhas do usuário vencem tudo.** Sync nunca sobrescreve categoria `user`, notas, exclusões.
   Precedência de categoria: usuário > regra > Pluggy > padrão.
4. **Segredos e dados bancários não saem da máquina.** Nunca leia `.env`, nunca imprima conteúdo de
   transações em logs, nunca envie dados do usuário para serviços externos além da própria Pluggy.
   Única exceção: o assistente de categorização manda ao Claude só o texto digitado + catálogo de
   categorias, nunca transações. → ADR-0007
5. **Lógica de negócio mora em `src/core` com teste.** Actions, rotas e tools MCP são adaptadores finos.
6. **UI e MCP compartilham os mesmos serviços** — nunca recalcule um número de forma diferente num deles.
7. Textos de UI em **pt-BR**; código, nomes e comentários em inglês.

## Como trabalhar aqui

- Antes de mudar comportamento: leia o teste do módulo. Mudou regra de domínio → teste primeiro.
- Mudou schema → `npm run db:generate` e confira o SQL gerado em `drizzle/`.
- Terminou → `npm run check`. Se tocou em Docker/next.config → `docker compose build app`.
- Regras detalhadas por área carregam sozinhas ao abrir arquivos (`.claude/rules/`).

## Roteamento de agentes

Para tarefas grandes, delegue (detalhes e pipelines em @docs/agents.md):

| Tarefa | Subagente / skill |
|---|---|
| Planejar feature, decidir arquitetura, escrever ADR | `architect` |
| Lógica financeira em `src/core` (orçamento, metas, recorrência) | `domain-engineer` |
| Qualquer coisa Pluggy / sync / Open Finance | `integration-engineer` + skill `pluggy-integration` |
| Telas e componentes | `frontend-engineer` |
| Cobrir com testes | `test-engineer` |
| Revisar diff antes de commit | `code-reviewer` (+ `security-auditor` se tocar em segredos/IO/rede) |
| Analisar as finanças do usuário | `financial-analyst` / skills `financial-review`, `budget-planner` |
| Feature ponta a ponta com time de agentes | skill `/ship <descrição>` |
