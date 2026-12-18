# ADR-0003 — Sync da Pluggy: cursor v2, incremental e idempotente

- Status: aceito
- Data: 2026-12-17

## Contexto
O endpoint v1 de transações (`GET /transactions` paginado por página) foi descontinuado pela Pluggy
(fim em 2026-12-31). Transações `PENDING` mudam de id/valor ao serem compensadas. O usuário edita
categorias, notas e exclusões localmente, e essas edições não podem ser perdidas num novo sync.
Webhooks exigem URL pública, o que contradiz o local-first.

## Decisão
- Usar `fetchAllTransactions` (paginação por cursor, v2) por conta.
- **Janela incremental**: `dateFrom = última data conhecida da conta − syncOverlapDays (10)`;
  primeira carga busca `initialSyncMonths (12)`.
- **Upsert por id da Pluggy**:
  - transação nova → passa por `categorize()` (regra do usuário > mapa Pluggy > padrão) e entra
    com `needsReview` conforme a confiança;
  - transação existente → atualiza **só campos do provedor** (valor, status, descrição bruta, saldo);
    nunca categoria `user`, notas ou `isExcluded`.
- `PENDING` que sumiram da resposta dentro da janela são removidos (foram compensados com outro id).
- Items em status quebrado (`LOGIN_ERROR`, `OUTDATED`, …) marcam a conexão e o sync segue nas demais.
- Toda execução grava um `sync_runs` (gatilho, contagens, erro) — auditável pela UI e pelo MCP.
- Gatilhos: botão na UI, `npm run sync` / container `cli`, tool MCP `sync_bank_data`. Sem webhooks.

## Consequências
- (+) Rodar o sync duas vezes não muda nada (testado em `pluggy-sync.test.ts`).
- (+) Edições do usuário sobrevivem a qualquer número de syncs.
- (−) A janela de sobreposição re-busca ~10 dias por conta a cada sync; custo desprezível.
- (−) Atualização não é em tempo real; aceitável para finanças pessoais.
