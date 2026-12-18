---
paths:
  - "src/integrations/pluggy/**"
  - "src/server/sync/**"
  - "src/app/api/pluggy/**"
---
# Integração Pluggy

Antes de mudar algo aqui, carregue a skill `pluggy-integration` (referência da API, sandbox, armadilhas).

- Use SEMPRE os métodos cursor do `pluggy-sdk` (`fetchAllTransactions`, `fetchAllItems`). O endpoint
  v1 paginado de transações é **descontinuado em 31/12/2026**.
- `mapper.ts` é puro e testado: sinal vem de `type` (DEBIT/CREDIT), magnitude de `amount`.
  Cartão: data = `creditCardMetadata.purchaseDate` quando existir.
- Sync é idempotente: upsert por id da Pluggy; janela de sobreposição re-lida a cada sync;
  PENDING que some da janela é apagado (Pluggy reemite com outro id quando posta).
- Campos do usuário (`categoryId` com source user/rule, `notes`, `isExcluded`, `needsReview`,
  `displayName`, `isHidden`) nunca são sobrescritos pelo sync.
- Client secret nunca vai para o browser: o front só recebe o connect token (30 min) de
  `/api/pluggy/connect-token`.
- Testes usam `fakePluggy()` de `src/test/fixtures.ts` — nunca a API real.
