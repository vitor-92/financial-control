# Sistema de agentes

Este repositório é feito para ser desenvolvido **e usado** com o Claude. Há dois públicos de agentes:

1. **Agentes de engenharia**: constroem e mantêm o código (subagentes, skills, hooks, regras).
2. **Agente de produto**: o copiloto financeiro que lê os dados do usuário via MCP.

Os dois compartilham um princípio: **contexto certo, no momento certo, com o menor poder necessário.**

```
                     CLAUDE.md (sempre carregado, ~80 linhas: mapa + regras de ouro + roteamento)
                              │
     ┌────────────────────────┼─────────────────────────────┐
     ▼                        ▼                             ▼
.claude/rules/*         .claude/skills/*              .claude/agents/*
(carregam por caminho)  (carregam por intenção)       (contexto isolado, ferramentas mínimas)
     │                        │                             │
     └──────────── .claude/hooks/* (determinístico: o que NÃO pode depender do modelo) ───┘
                              │
                        .mcp.json → orca-finance (dados) · pluggy-docs (documentação oficial)
```

## Engenharia de contexto: o que vai onde

| Mecanismo | Quando carrega | O que guarda aqui | Por quê |
|---|---|---|---|
| `CLAUDE.md` | toda sessão | mapa do código, comandos, 7 regras de ouro, tabela de roteamento | curto de propósito: tudo que está aqui custa tokens em todas as conversas |
| `.claude/rules/` com `paths:` | ao ler/editar arquivo do caminho | regras de dinheiro (core/server/mcp), Pluggy, banco, UI, testes | conhecimento específico só aparece onde é relevante |
| Skills | quando a descrição casa com a tarefa, ou via `/nome` | procedimentos (migração, sync, gate) e conhecimento denso (API Pluggy) com `references/` | divulgação progressiva: o SKILL.md é curto e aponta para referências que só são lidas se necessário |
| Subagentes | delegação explícita ou proativa | persona + checklist + ferramentas mínimas | isolam leitura pesada do contexto principal e permitem paralelismo |
| Hooks | eventos do ciclo de vida | guarda de segredos, PII, lint de dinheiro, contexto da sessão | instruções podem ser ignoradas; hooks não |
| `@imports` | com o arquivo que importa | `docs/*.md` a partir do CLAUDE.md | uma fonte de verdade para humanos e agentes |

## Subagentes

| Agente | Modelo | Ferramentas | Papel | Memória |
|---|---|---|---|---|
| `architect` | opus (effort high) | leitura + Write (só ADR) | plano de fatia vertical, contratos, paralelização | projeto |
| `domain-engineer` | opus | edição + vitest | `src/core`, TDD, bordas financeiras | — |
| `integration-engineer` | sonnet | edição + CLI + MCP `pluggy-docs`, skill `pluggy-integration` pré-carregada | Pluggy/sync | — |
| `frontend-engineer` | sonnet | edição + build, skill `new-feature` | telas, gráficos, a11y | — |
| `test-engineer` | sonnet | edição + vitest | achar o caso que quebra | — |
| `code-reviewer` | opus (effort high) | **somente leitura** | correção financeira, sync, arquitetura | projeto (padrões de erro recorrentes) |
| `security-auditor` | opus | **somente leitura** | segredos, PII, Docker, MCP | — |
| `financial-analyst` | opus | **só tools MCP de leitura** | copiloto do usuário | **local** (não versionada: preferências do usuário nunca vão para o git) |

Escolhas deliberadas:
- **Modelo por papel**: julgamento (arquitetura, revisão, segurança, finanças) usa o modelo mais capaz;
  execução bem especificada usa um modelo mais rápido.
- **Revisores não editam** (`disallowedTools: Edit, Write`): quem acha o problema não é quem o "conserta"
  silenciosamente, e o achado fica auditável.
- **O analista não escreve**: propostas voltam ao agente principal, que pede confirmação ao usuário
  (e o `settings.json` exige `ask` nas tools de escrita — dupla barreira).

## Skills

| Skill | Tipo | Destaques |
|---|---|---|
| `pluggy-integration` | conhecimento | modelo mental do fluxo, 7 armadilhas reais, `references/` (API, sandbox, troubleshooting) |
| `new-feature` | procedimento | ordem da fatia vertical + checklist |
| `db-migration` | procedimento | injeta `ls drizzle` dinamicamente; teste de migração sobre cópia do banco real |
| `sync-bank-data` | operação `/sync-bank-data` | injeta `db:status` e `docker compose ps` antes de decidir local vs. Docker |
| `docker-ops` | operação | topologia, backup WAL-safe, diagnóstico |
| `quality-gate` | operação | script determinístico: typecheck → lint → test → secret-scan → build [→ docker] |
| `financial-review` | produto, `context: fork` + `agent: financial-analyst` | roda isolada no analista e devolve só o relatório |
| `budget-planner` | produto | diagnóstico → proposta → **confirmação** → escrita |
| `categorization-tuning` | produto | agrupa a caixa de revisão e propõe regras em lote |
| `ship` | orquestração, só manual (`disable-model-invocation`) | pipeline multiagente completo |

## Pipeline `/ship` (orquestração)

```
         ┌──────────┐
 pedido ─▶ architect │── contratos + plano (paralelo?) ──┐
         └──────────┘                                    ▼
   ┌─────────────────┬────────────────────┬──────────────────┐   (mesma mensagem →
   ▼                 ▼                    ▼                  │    execução paralela)
domain-engineer  integration-engineer  frontend-engineer     │
   └─────────────────┴─────────┬──────────┘                  │
                               ▼                             │
                  orquestrador integra + npm run check       │
                               ▼                             │
                         test-engineer                       │
                               ▼                             │
              code-reviewer ∥ security-auditor (leitura independente)
                               ▼
                         quality-gate ──▶ resumo ao usuário (sem commit automático)
```
Regras de orquestração: cada delegação diz quais arquivos a trilha **pode e não pode** tocar (evita
conflito entre agentes paralelos); revisores recebem o diff, não a conclusão do orquestrador (evita
viés de confirmação); tarefas pequenas pulam o pipeline (custo de tokens precisa se pagar).

## Hooks (determinísticos)

| Evento | Script | Faz |
|---|---|---|
| `SessionStart` | `session-context.mjs` | injeta branch, arquivos sujos, contagens do banco, conexões quebradas, containers |
| `UserPromptSubmit` | `prompt-pii-guard.mjs` | bloqueia prompt com CPF, cartão (validação Luhn) ou secret da Pluggy |
| `PreToolUse` | `guard-secrets.mjs` | nega leitura de `.env`/`.db` e dump de env/SQLite; pede confirmação para `down -v`, `git add .`, `push` |
| `PostToolUse` (Edit/Write) | `post-edit-check.mjs` | heurísticas de dinheiro (float, `*100`, relógio no core) + ESLint do arquivo; devolve ao Claude para corrigir |

Hooks são Node (`.mjs`) para funcionar igual em Windows, macOS e Linux. As regras de `permissions.deny`
no `settings.json` repetem as proteções críticas — defesa em profundidade.

## MCP

### `orca-finance` (este repo, `mcp/server.ts`)
- **Mesma camada de serviços da UI** → agente e tela nunca divergem num número.
- **Tools com formato de tarefa** (overview, budgets, goals, recurring…) em vez de SQL livre: menos
  chamadas, respostas menores, impossível corromper o banco.
- **Anotações** (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) + `settings.json`:
  leituras liberadas, escritas com `ask`.
- **Dinheiro na borda**: entrada em reais (ergonômico para o modelo), conversão imediata para centavos;
  saída com valores formatados em BRL.
- **Prompt** `revisao-mensal` exposto pelo servidor (aparece como comando no cliente MCP).
- Roda no Docker (`docker compose run --rm -T mcp`) compartilhando o volume do app; logs só no stderr.
- Testado ponta a ponta com o client oficial do SDK via `InMemoryTransport` (`mcp/server.test.ts`).

### `pluggy-docs` (oficial, HTTP)
Documentação da Pluggy consultável pelo `integration-engineer` — evita alucinar endpoints/campos.

## Privacidade como requisito de design
- Dados bancários nunca entram em git, imagem Docker, logs, memória versionada ou prompts por acidente.
- O que o agente vê do banco no início da sessão são **contagens**, nunca conteúdo.
- O analista financeiro usa memória `local` (`.claude/agent-memory-local/`, ignorada pelo git).

## Como estender
- **Nova skill**: `.claude/skills/<nome>/SKILL.md` com `description` que diga *quando* usar; conteúdo denso
  em `references/`; scripts determinísticos em `scripts/`. Mantenha o SKILL.md < 150 linhas.
- **Novo agente**: menor conjunto de ferramentas que resolve; checklist explícito; formato de saída fixo.
- **Nova tool MCP**: siga o passo 4 da skill `new-feature` (anotação, conversão de dinheiro, teste, permissão).
