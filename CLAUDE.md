# Finanças — guia para agentes

Aplicativo de Windows para finanças pessoais, **local-first**: contas e transações entram por Open Finance
(Pluggy) ou por extrato, ficam num SQLite **criptografado** no computador do usuário e viram orçamentos,
metas, recorrências e planejamento 50/30/20. Toda a lógica é Rust; a janela (Tauri) mostra uma interface
React. A mesma camada de serviços alimenta a janela e um **servidor MCP**, então o Claude pode atuar como
copiloto sobre os mesmos números.

Produto e benchmark: @docs/product.md · Arquitetura: @docs/architecture.md · Sistema de agentes: @docs/agents.md

## Comandos

| Objetivo | Comando |
|---|---|
| Abrir o app em desenvolvimento | `npm run dev` |
| Gate de qualidade (rode antes de dizer "pronto") | `npm run check` |
| O mesmo, abrindo a janela de verdade | `npm run check -- --window` |
| Testes de um módulo | `cargo test -p finance-core budgets` |
| Testes da interface e dos hooks | `npm test` |
| Gerar o instalador | `npm run desktop:build` (sai em `target/release/bundle/nsis`) |
| Servidor de Open Finance (Docker) | `docker compose up -d --build` |

Use sempre um perfil descartável ao testar à mão: `FINANCAS_PROFILE=<pasta nova>`.

## Mapa do código

```
crates/core/       Domínio PURO (sem IO): money, dates, rules, budgets, goals, recurring, cashflow, planner
crates/app/        Serviços e IO: banco criptografado, cofre, backup, sync, extratos, assistente.
                   api.rs é o contrato único: call(app, nome, argumentos) → JSON
crates/mcp/        Servidor MCP por stdio (17 tools + prompt), sobre os mesmos serviços
crates/gateway/    Servidor que repassa Open Finance à Pluggy sem guardar nada (Docker)
crates/libsqlite3-sys/  SQLite com criptografia, compilado junto (ADR-0008); não editar
src-tauri/         A janela: abre o perfil, expõe `call`, agenda backup, atualiza o app
ui/                Interface React: pages/, components/, lib/backend.ts (fala com o Rust)
crates/app/migrations/  Migrações SQL: só acrescente, nunca edite uma existente
```

Dependência em um só sentido: `src-tauri|mcp → app → core`. O `gateway` não depende de nenhum deles.

## Regras de ouro (não negociáveis)

1. **Dinheiro é inteiro em centavos** (`Cents`, `*_cents`). Texto e decimal viram centavos só em
   `core/money.rs`. Sinal: negativo = saiu dinheiro. → ADR-0002
2. **Datas são `YYYY-MM-DD`** no calendário de São Paulo. O core recebe `today`; não lê o relógio.
3. **Escolhas do usuário vencem tudo.** Sync e importação nunca sobrescrevem categoria `user`, notas, exclusões.
   Precedência de categoria: usuário > regra > pagamento de fatura > Pluggy > padrão.
4. **Segredos e dados bancários não saem da máquina.** Nunca leia `.env` nem o perfil do usuário, nunca
   imprima conteúdo de transações em logs, nunca envie dados do usuário para serviços externos além da
   Pluggy (direto ou pelo gateway, que não guarda). Única exceção: o assistente de categorização manda ao
   Claude só o texto digitado + catálogo de categorias, nunca transações. → ADR-0007. O MCP, quando o usuário o liga,
   entrega o que for consultado ao provedor de IA dele; as telas avisam.
5. **Lógica de negócio mora em `crates/core` com teste.** `api.rs`, tools MCP e telas são adaptadores finos.
6. **Janela e MCP compartilham os mesmos serviços**: nunca recalcule um número de forma diferente num deles.
7. Textos de tela em **pt-BR**; código, nomes e comentários em inglês.

## Como trabalhar aqui

- Antes de mudar comportamento: leia o teste do módulo. Mudou regra de domínio → teste primeiro.
- Mudou o banco → skill `db-migration`. Mudou a tela → confira na janela (`npm run check -- --window`).
- Terminou → `npm run check`. Regras por área carregam sozinhas ao abrir arquivos (`.claude/rules/`).

## Roteamento de agentes

Para tarefas grandes, delegue (detalhes e pipelines em @docs/agents.md):

| Tarefa | Subagente / skill |
|---|---|
| Planejar feature, decidir arquitetura, escrever ADR | `architect` |
| Lógica financeira em `crates/core` | `domain-engineer` |
| Pluggy, sync, gateway | `integration-engineer` + skill `pluggy-integration` |
| Telas e componentes | `frontend-engineer` |
| Cobrir com testes | `test-engineer` |
| Revisar diff antes de commit | `code-reviewer` (+ `security-auditor` se tocar em segredos/IO/rede) |
| Backup, perfil, instalador, janela | skill `desktop-ops` · nova versão: skill `release-windows` |
| Analisar as finanças do usuário | `financial-analyst` / skills `financial-review`, `budget-planner` |
| Feature ponta a ponta com time de agentes | skill `/ship <descrição>` |
