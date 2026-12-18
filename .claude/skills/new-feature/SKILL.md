---
name: new-feature
description: Playbook de fatia vertical para adicionar uma funcionalidade ao Orca Finanças (schema → core → serviço → MCP → action → UI → testes → docs), na ordem que mantém tudo compilando e testado. Use ao implementar qualquer feature que atravesse camadas.
---
# Nova funcionalidade — fatia vertical

Siga a ordem; cada etapa termina compilando (`npm run typecheck`) e com testes verdes.

1. **Schema** (se precisar persistir) — `src/db/schema.ts`, depois skill `db-migration`.
2. **Domínio** — função pura em `src/core/<area>.ts` + `<area>.test.ts`. Recebe dados prontos e `today`;
   devolve um objeto de resultado tipado. Sem IO.
3. **Serviço** — `src/server/<area>.ts`: consulta o banco, chama o core, devolve "view models".
   Primeiro parâmetro `db: DB`. Validação de entrada com zod (`<x>InputSchema`). Teste com `testDb()`.
4. **MCP** (se o agente deve enxergar/agir) — tool em `mcp/server.ts` chamando o MESMO serviço.
   Leitura: `annotations: READ`. Escrita: `WRITE` + descrição pedindo confirmação + entrada de dinheiro
   em reais convertida com `toCents`. Adicione a tool ao `ask`/`allow` em `.claude/settings.json` e
   ao `tools:` do agente `financial-analyst` se for leitura. Teste em `mcp/server.test.ts`.
5. **Action** — `src/app/actions.ts`: parse do FormData → serviço → `run()` (revalida).
6. **UI** — Server Component em `src/app/<rota>/page.tsx` lendo o serviço; interatividade em
   `src/components/app/*` com `useAction()`. Siga `.claude/rules/ui.md`. Nova rota → item no `Sidebar`.
7. **Docs** — atualize `docs/product.md` (o que o usuário ganha) e, se houver decisão, um ADR.
8. **Gate** — skill `quality-gate`.

Checklist detalhado de revisão: [checklist.md](checklist.md).
