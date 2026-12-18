---
paths:
  - "src/db/**"
  - "drizzle/**"
  - "drizzle.config.ts"
---
# Banco de dados

- Schema único em `src/db/schema.ts`. Após editar: `npm run db:generate -- --name <descricao>` e
  revise o SQL. Arquivos em `drizzle/` são gerados — nunca edite nem apague migrações já commitadas.
- Migrações rodam automaticamente no boot (`openDatabase`). Precisam ser compatíveis com dados
  existentes: coluna nova = nullable ou com default.
- Convenções: dinheiro `*_cents INTEGER`; datas `TEXT YYYY-MM-DD`; timestamps ISO UTC; booleanos
  `integer({ mode: "boolean" })`; enums via `text({ enum })` com a const exportada.
- Categorias de sistema vêm de `SYSTEM_CATEGORIES` (código) e são semeadas de forma idempotente.
- Nunca rode SQL destrutivo no banco real (`data/finance.db` ou o volume Docker `finance-data`).
  Para experimentos: `DATABASE_PATH=data/scratch.db`.
