---
name: new-feature
description: Playbook de fatia vertical para adicionar uma funcionalidade ao Finanças (banco → core → serviço → contrato → MCP → tela → testes → docs), na ordem que mantém tudo compilando e testado. Use ao implementar qualquer feature que atravesse camadas.
---
# Nova funcionalidade — fatia vertical

Siga a ordem; cada etapa termina compilando e com testes verdes.

1. **Banco** (se precisar guardar): skill `db-migration`.
2. **Domínio**: função pura em `crates/core/src/<area>.rs`, com testes no mesmo arquivo. Recebe dados prontos e
   `today`; devolve uma struct. Sem IO.
3. **Serviço**: `crates/app/src/<area>.rs`. Consulta o banco, chama o core. Recebe `&Connection` ou `&Transaction`.
   Teste com `Db::in_memory()`.
4. **Contrato**: tela ou ação em `crates/app/src/api.rs`, com teste em `call(…)`. Só valida, chama e formata.
5. **MCP** (se o Claude deve ver ou agir): tool em `crates/mcp/src/tools.rs` chamando o MESMO serviço. Escrita leva
   anotação e pede confirmação na descrição. Inclua em `allow` ou `ask` de `.claude/settings.json` e, se for leitura,
   nas `tools:` do agente `financial-analyst`.
6. **Tela**: tipos em `ui/src/lib/types.ts`, página em `ui/src/pages/`, item em `ROUTES` (`app.tsx`). Siga
   `.claude/rules/ui.md`. Fluxo principal novo → passo em `ui/e2e/smoke.mjs`.
7. **Docs**: `docs/product.md` (o que o usuário ganha) e, se houver decisão, um ADR.
8. **Gate**: skill `quality-gate`.

Checklist de revisão: [checklist.md](checklist.md).
