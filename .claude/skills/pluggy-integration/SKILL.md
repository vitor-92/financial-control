---
name: pluggy-integration
description: Conhecimento operacional da API Pluggy (Open Finance Brasil) para este projeto - autenticação, connect token, items e seus status, contas, transações v2 com cursor, categorias, sandbox e armadilhas de sinal/data/cartão. Use ao alterar crates/app/src/pluggy.rs, sync.rs, crates/gateway ou ao diagnosticar um sync.
when_to_use: "pluggy, open finance, sincronização, item, connect token, widget de conexão, LOGIN_ERROR, transações duplicadas, categoria da pluggy"
---
# Integração Pluggy

## Modelo mental
```
clientId/secret ──POST /auth──▶ apiKey (2h, renovada pelo cliente)
GET /connectors (catálogo, cache 6h) ──▶ BankPicker: usuário escolhe QUAL instituição
apiKey ──POST /connect_token──▶ accessToken (30 min) ──▶ widget com selectedConnectorId
widget (usuário consente no banco) ──onSuccess──▶ item.id ──▶ ação `sync` {connected}
Item (1 conexão/instituição) ─┬─ Accounts (BANK | CREDIT)
                              └─ Transactions (por conta, cursor /v2/transactions)
```
No código: `crates/app/src/pluggy.rs` (cliente HTTP e conversão), `sync.rs` (orquestra),
`crates/core/src/connectors.rs` (catálogo puro: seções/ordem/busca), `crates/gateway` (repasse). O cliente fala
direto com a Pluggy (credenciais do usuário) ou com o gateway (código de acesso): mesmas rotas. Várias conexões são normais: cada Item vira um grupo no escopo
"Visualizando" (ADR-0006). O catálogo depende do plano — app de teste só vê sandbox + MeuPluggy
(conector 200, OAuth, agrega os bancos reais do usuário); nunca fixe ids de bancos no código.

## Regras que já custaram bugs
1. **Sinal**: use `type` (DEBIT = saída) e `Math.abs(amount)`. O sinal de `amount` difere entre conta
   corrente e cartão.
2. **Data**: datas "só dia" chegam como meia-noite UTC → a conversão de `core/dates.rs` preserva o dia. Em cartão, prefira
   `creditCardMetadata.purchaseDate` (data da compra) à data de lançamento.
3. **Pendentes**: transações `PENDING` podem reaparecer com **outro id** quando postadas. O sync re-lê uma
   janela (`syncOverlapDays`, padrão 10) e apaga PENDING que sumiram dela.
4. **v1 descontinuado**: `GET /transactions` (paginado) sai em **31/12/2026**. Use só
   `GET /v2/transactions` (campo `next`).
5. **Categorias**: ids hierárquicos de 8 dígitos (`11020000` = Food delivery), exceto seguros com 9
   (`200300000`). Mapeamento por prefixo mais longo em `crates/core/src/categories.rs`.
6. **Status de item** que exigem ação do usuário: `LOGIN_ERROR`, `OUTDATED`, `WAITING_USER_INPUT`,
   `WAITING_USER_ACTION`. Resolva abrindo o widget em modo update (ação `connect_token` com a conexão), nunca
   recriando o item (gera duplicata).
7. **Segredo**: no cofre do Windows ou no `.env` do gateway. A interface recebe apenas o connect token.

## Tarefas comuns
- Validar credenciais: **Configurações → Open Finance → Conferir e salvar** testa antes de guardar.
- Testar sem banco real: sandbox (ver [references/sandbox.md](references/sandbox.md)).
- Campo novo da API → confirme no MCP `pluggy-docs`, mapeie em `pluggy.rs`, adicione coluna (skill `db-migration`),
  teste a conversão e o sync.
- Diagnóstico de sync: [references/troubleshooting.md](references/troubleshooting.md).
- Endpoints e campos: [references/api.md](references/api.md). O que não estiver lá: MCP `pluggy-docs`, em vez de supor.
