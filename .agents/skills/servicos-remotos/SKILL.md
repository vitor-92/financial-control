---
name: servicos-remotos
description: Avaliar redes, licenciamento, atualização e backup gerenciado sem retirar controle dos dados locais.
---

Verifique `src/lib/env.ts`, `src/proxy.ts`, `src/integrations/pluggy` e `docs/windows-offline.md`. Rode `npm test -- src/server/sync/pluggy-sync.test.ts` e confirme que `/api/pluggy/connectors` retorna 403 no pacote offline.

Modele dados enviados, finalidade, processamento e descarte. Trate credenciais como segredos e desabilite persistência de conteúdo financeiro remoto em logs, filas, caches e relatórios. Preserve consulta, edição, exportação e restauração durante indisponibilidade ou cancelamento. Backup gerenciado deve usar o mesmo contêiner criptografado e a chave permanecer com o usuário.
