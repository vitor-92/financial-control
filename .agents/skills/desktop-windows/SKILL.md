---
name: desktop-windows
description: Empacotar, abrir e verificar a aplicação Windows com o runtime Node e Next standalone.
---

Execute `npm run desktop:package` no Windows e abra `Financas.cmd` na pasta impressa. Para teste controlado, execute `Financas.ps1 Open -Profile <pasta-nova> -NoBrowser` e visite a URL impressa. Revise `scripts/desktop/package.mjs`, `scripts/desktop/launch.mjs` e `src/proxy.ts`.

Confirme que o pacote contém Node, migrações e assets locais e que nenhum `.env` ou banco foi distribuído. Verifique escuta exclusiva em loopback, criação de conta e lançamento, encerramento e reabertura com bloqueio de rede externa. Classifique a evidência como execução no host de desenvolvimento, instalação limpa ou teste do instalador assinado.

## Janela Tauri

Use `npm run desktop:tauri` para gerar o executável com WebView2 e o instalador NSIS. Confira que o processo Node encerra ao fechar a janela e que a ferramenta PowerShell de backup usa o mesmo perfil. Inspecione `src-tauri/src/sidecar.rs` e `src-tauri/src/updates.rs`. Em build de teste com canal assinado, recuse a atualização, confira o indicador, altere **Avisar ao iniciar**, reinicie e confirme a preferência. Valide que um manifesto HTTPS com assinatura inválida não instala o pacote.
