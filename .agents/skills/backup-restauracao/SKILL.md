---
name: backup-restauracao
description: Implementar e testar cópias criptografadas, destinos Windows e recuperação de perfis.
---

Leia `scripts/desktop/backup.mjs`, `scripts/desktop/Financas.ps1` e `docs/windows-offline.md`. Execute `npm test -- src/test/desktop-backup.test.ts`. Rode `NewKey`, `SaveKey`, `Backup`, `Verify`, `Status` e `Restore` em perfis fictícios. Compare valores, IDs, categorias e histórico com o original.

Use uma pasta local, uma unidade removível e um UNC SMB autorizado. Simule desconexão e interrupção antes da publicação. A última cópia válida deve permanecer verificável. Teste em outro perfil e, para qualificar a distribuição, em Windows limpo com a chave portátil.
