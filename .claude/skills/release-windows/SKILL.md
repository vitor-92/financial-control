---
name: release-windows
description: Preparar uma nova versão do Finanças para Windows, com número de versão automático e rascunho no GitHub Releases. Use só quando o usuário pedir uma release ou nova versão.
---

Use quando o usuário pedir para criar uma release Windows. Confirme que o commit a empacotar está no branch padrão do GitHub e que as alterações esperadas estão nele.

1. Rode `git fetch --tags` e compare o branch padrão com a maior tag estável `app-vMAJOR.MINOR.PATCH`. Decida pelo diff e pelo efeito em usuários e dados. Use `patch` para correções, `minor` para funcionalidades compatíveis e `major` para incompatibilidades. Confira com `node scripts/release/version.mjs <incremento>`. Na primeira release use a versão inicial de `src-tauri/tauri.conf.json`. O modo `auto` do workflow usa commits convencionais (`feat` implica `minor`, `!` ou `BREAKING CHANGE:` implica `major`, demais implicam `patch`). Se commits e diff divergirem, use o incremento que corresponde ao diff.
2. Verifique `npm run check -- --window`. Confira se `.github/workflows/release-windows.yml` está no branch padrão e se a configuração de assinatura descrita em `docs/release-windows.md` está disponível. Mantenha a chave privada fora do repositório e dos logs.
3. Com pedido explícito para criar a release, execute `gh workflow run release-windows.yml -f incremento=<incremento>`. Acompanhe com `gh run list --workflow release-windows.yml` e `gh run watch <id> --exit-status`. A execução prepara um rascunho com instalador, assinatura e `latest.json`.
4. Confira a versão no rascunho e nos assets, teste a instalação com dados fictícios e informe o link. Publique somente com autorização explícita e confirme que o endpoint `releases/latest/download/latest.json` retorna a versão publicada.
