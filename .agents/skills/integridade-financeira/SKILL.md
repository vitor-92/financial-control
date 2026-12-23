---
name: integridade-financeira
description: Revisar centavos, datas, saldos, transferências, conciliação e idempotência de importações.
---

Leia `src/core/money.ts`, `src/core/dates.ts`, `src/core/cashflow.ts`, `src/server/accounts.ts` e `src/server/sync/pluggy-sync.ts`. Preserve centavos inteiros, calendário local de São Paulo, sinal dos lançamentos e os saldos separados do fluxo. Use transações nos writes compostos.

Execute `npm test -- src/core/money.test.ts src/core/dates.test.ts src/core/cashflow.test.ts src/server/sync/pluggy-sync.test.ts`. Inclua virada de mês, arredondamento negativo e importação repetida com IDs do provedor. Verifique que revisões, categorias e exclusões manuais sobrevivem à repetição e que transferências excluídas ficam fora do fluxo.

Para extratos offline, execute `npm test -- src/server/statement-transfer.test.ts` e siga [o guia](../../../docs/extratos.md). Reimporte o mesmo arquivo e confira a contagem, os IDs e os ajustes do usuário. Verifique data ISO, moeda da conta e centavos.
