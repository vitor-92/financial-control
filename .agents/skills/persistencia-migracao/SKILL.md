---
name: persistencia-migracao
description: Alterar esquema SQLite, migrar bancos existentes e verificar vínculos, IDs e histórico.
---

Leia `src/db/schema.ts`, `src/db/client.ts` e `drizzle/meta/_journal.json`. Para mudanças de esquema use `npm run db:generate` e execute `npm run db:migrate` com `DATABASE_PATH` apontado a uma cópia fictícia. Use transações para operações compostas e preserve IDs, saldos, categorias e históricos.

Use `Financas.ps1 Migrate -File <banco> -Profile <pasta-nova>` para importar o banco legado. Teste a origem com WAL aberto, perfil de destino ocupado e compatibilidade após reabertura. Execute `npm test -- src/test/desktop-backup.test.ts`.
