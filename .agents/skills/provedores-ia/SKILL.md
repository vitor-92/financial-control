---
name: provedores-ia
description: Avaliar assistentes opcionais, minimização de dados, CLI oficial e aprovação de mudanças.
---

Leia `src/server/categorization-assistant.ts`, `src/integrations/anthropic/categorization-interpreter.ts` e `docs/windows-offline.md`. Execute `npm test -- src/server/categorization-assistant.test.ts src/core/categorization-command.test.ts`. Verifique separação entre interpretar, inspecionar e aplicar, e que resultados oficiais permanecem determinísticos.

Se um provedor CLI for implementado, use executável oficial instalado e autenticado pelo usuário. Torne explícitos destino, campos enviados e consentimento, reduza o conteúdo e preserve aprovação antes de alterar lançamentos. Verifique termos de distribuição antes de comercializar.
