# ADR-0004 — Copiloto via MCP sobre a camada de serviços

- Status: aceito · execução atualizada pelo ADR-0009: mesmos princípios, implementação em `crates/mcp`
- Data: 2026-12-17

## Contexto
Queremos que o Claude responda perguntas sobre as finanças reais do usuário ("quanto gastei com
delivery?", "monte meu orçamento") sem que os dados saiam da máquina e sem que o agente invente números
diferentes dos que a tela mostra.

## Decisão
- Um servidor MCP (`mcp/server.ts`, fábrica `createFinanceServer(db)`) que chama **os mesmos serviços**
  de `src/server` usados pelas páginas e actions.
- **Tools com formato de tarefa** (overview, budgets, goals, recurring, spending_by_category…) em vez
  de uma tool genérica de SQL.
- Anotações MCP em todas as tools (`readOnlyHint`, `destructiveHint`, `idempotentHint`,
  `openWorldHint`); no `settings.json`, leituras liberadas e escritas com `ask`.
- Dinheiro entra em **reais** (ergonômico para o modelo) e é convertido para centavos na borda;
  sai formatado em BRL.
- Transporte stdio, rodando em `docker compose run --rm -T mcp` sobre o mesmo volume; logs só no stderr.
- Testado ponta a ponta com o client oficial do SDK via `InMemoryTransport`.

## Consequências
- (+) Agente e UI nunca divergem num número (regra de ouro 6).
- (+) Respostas pequenas e já agregadas → menos tokens, menos chamadas.
- (+) Impossível corromper o banco por SQL mal escrito; escritas passam por validação zod e confirmação.
- (−) Perguntas fora do catálogo de tools exigem nova tool (o caminho está na skill `new-feature`).

## Alternativas rejeitadas
- **Tool de SQL livre**: poder demais, respostas enormes, e cada pergunta reimplementa a semântica de
  despesa/transferência de forma diferente.
- **LLM embutido no app** (chamada direta à API a partir da UI): mandaria extratos para fora da máquina
  por padrão; com MCP, o usuário escolhe o cliente e vê cada chamada.
