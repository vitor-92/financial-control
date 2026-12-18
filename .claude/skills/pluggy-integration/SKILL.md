---
name: pluggy-integration
description: Conhecimento operacional da API Pluggy (Open Finance Brasil) para este projeto - autenticação, connect token, items e seus status, contas, transações v2 com cursor, categorias, sandbox e armadilhas de sinal/data/cartão. Use ao alterar src/integrations/pluggy, src/server/sync, rotas /api/pluggy ou ao diagnosticar um sync.
when_to_use: "pluggy, open finance, sincronização, item, connect token, widget de conexão, LOGIN_ERROR, transações duplicadas, categoria da pluggy"
---
# Integração Pluggy

## Modelo mental
```
clientId/secret ──POST /auth──▶ apiKey (2h, o SDK renova sozinho)
GET /connectors (catálogo, cache 6h) ──▶ BankPicker: usuário escolhe QUAL instituição
apiKey ──POST /connect_token──▶ accessToken (30 min) ──▶ widget com selectedConnectorId
widget (usuário consente no banco) ──onSuccess──▶ item.id ──▶ POST /api/pluggy/items ──▶ syncAll
Item (1 conexão/instituição) ─┬─ Accounts (BANK | CREDIT)
                              └─ Transactions (por conta, cursor /v2/transactions)
```
No código: `src/integrations/pluggy/client.ts` (singleton do SDK), `mapper.ts` (puro),
`src/server/sync/pluggy-sync.ts` (orquestra), `connectors.ts` (catálogo puro: seções/ordem/busca),
rotas em `src/app/api/pluggy/`. Várias conexões são normais: cada Item vira um grupo no escopo
"Visualizando" (ADR-0006). O catálogo depende do plano — app de teste só vê sandbox + MeuPluggy
(conector 200, OAuth, agrega os bancos reais do usuário); nunca fixe ids de bancos no código.

## Regras que já custaram bugs
1. **Sinal**: use `type` (DEBIT = saída) e `Math.abs(amount)`. O sinal de `amount` difere entre conta
   corrente e cartão. Função: `signedAmountCents`.
2. **Data**: datas "só dia" chegam como meia-noite UTC → `toLocalDate` preserva o dia. Em cartão, prefira
   `creditCardMetadata.purchaseDate` (data da compra) à data de lançamento.
3. **Pendentes**: transações `PENDING` podem reaparecer com **outro id** quando postadas. O sync re-lê uma
   janela (`syncOverlapDays`, padrão 10) e apaga PENDING que sumiram dela.
4. **v1 descontinuado**: `GET /transactions` (paginado) sai em **31/12/2026**. Use só
   `fetchAllTransactions` / `fetchTransactionsCursor` (→ `GET /v2/transactions`, campo `next`).
5. **Categorias**: ids hierárquicos de 8 dígitos (`11020000` = Food delivery), exceto seguros com 9
   (`200300000`). Mapeamento por prefixo mais longo em `src/core/categories.ts`. Árvore completa:
   `npm run pluggy:check -- --categories`.
6. **Status de item** que exigem ação do usuário: `LOGIN_ERROR`, `OUTDATED`, `WAITING_USER_INPUT`,
   `WAITING_USER_ACTION`. Resolva abrindo o widget em modo update (`updateItem={itemId}`), nunca
   recriando o item (gera duplicata).
7. **Segredo**: só servidor. O browser recebe apenas o connect token.

## Tarefas comuns
- Validar credenciais: `npm run pluggy:check` (Docker: `docker compose run --rm cli pluggy:check`).
- Testar sem banco real: sandbox (ver [references/sandbox.md](references/sandbox.md)).
- Campo novo da API → confirme o tipo em `node_modules/pluggy-sdk/dist/types/`, mapeie em `mapper.ts`,
  adicione coluna (skill `db-migration`), fixture em `src/test/fixtures.ts`, teste no mapper e no sync.
- Diagnóstico de sync: [references/troubleshooting.md](references/troubleshooting.md).
- Referência de endpoints/campos: [references/api.md](references/api.md). Para o que não estiver lá, use o
  MCP `pluggy-docs` (servidor de documentação oficial) em vez de supor.
