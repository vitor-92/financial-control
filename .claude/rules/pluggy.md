---
paths:
  - "crates/app/src/pluggy.rs"
  - "crates/app/src/sync.rs"
  - "crates/core/src/connectors.rs"
  - "crates/core/src/institutions.rs"
  - "crates/gateway/**"
---
# Open Finance

Antes de mudar algo aqui, carregue a skill `pluggy-integration` (API, sandbox, armadilhas).

- Transações só por `GET /v2/transactions` (cursor). O endpoint v1 sai do ar em 31/12/2026.
- Sinal vem de `type` (DEBIT/CREDIT), magnitude de `amount`. No cartão, a data é `purchaseDate` quando existir.
- Sync é idempotente: upsert por id da Pluggy, janela relida a cada sync, PENDING que some da janela é apagada.
- Campos do usuário (categoria com origem `user`/`rule`, notas, exclusão, revisão, apelido, conta oculta) nunca são
  sobrescritos.
- **Gateway**: não grava, não cacheia resposta e não registra pedidos. Confere o dono da conexão antes de repassar.
  Rota nova só se o app precisar, com teste de acesso negado para outro usuário.
- Testes usam servidor falso em `127.0.0.1` ou dados montados: nunca a API real.
