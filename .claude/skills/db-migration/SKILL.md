---
name: db-migration
description: Procedimento seguro para mudar o schema SQLite (Drizzle) - editar schema.ts, gerar migração, revisar o SQL, testar contra dados existentes e no Docker. Use sempre que src/db/schema.ts mudar.
allowed-tools: Bash(npm run db:generate*) Bash(npx vitest *) Bash(npm run typecheck) Bash(npm run db:status*)
---
# Migração de banco

Migrações existentes:
!`ls drizzle`

1. Edite `src/db/schema.ts` seguindo `.claude/rules/database.md` (centavos, datas texto, enums).
   Colunas novas em tabela com dados: **nullable ou com default** — o boot migra o banco real do usuário.
2. Gere: `npm run db:generate -- --name <verbo_objeto>` (ex.: `add_account_institution`).
3. Revise o SQL gerado em `drizzle/NNNN_*.sql`:
   - SQLite não faz `ALTER COLUMN`; o Drizzle recria a tabela (`__new_*` + `INSERT SELECT`). Confirme que
     nenhum dado é descartado e que FKs/índices voltam.
   - Nada de `DROP` de coluna com dado do usuário sem plano explícito no ADR.
4. Teste: `npx vitest run` (todos os testes migram um banco em memória do zero).
5. Teste a migração **sobre dados existentes** numa cópia:
   `cp data/finance.db data/scratch.db && DATABASE_PATH=data/scratch.db npm run db:migrate && DATABASE_PATH=data/scratch.db npm run db:status`
6. Docker: o container `app` migra no boot; após `docker compose up -d --build app`, verifique
   `curl -s localhost:3000/api/health`.
7. Nunca edite ou apague uma migração já commitada — crie outra.
