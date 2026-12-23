---
name: desktop-ops
description: Abrir, testar, empacotar e diagnosticar o aplicativo de Windows - janela Tauri, perfil local, backup e restauração, MCP e teste automático da janela. Use para rodar o app, conferir uma tela, investigar perfil ou backup, ou gerar o instalador.
allowed-tools: Bash(npm run dev*) Bash(npm run desktop:*) Bash(cargo test *) Bash(ls *)
---
# Operar o aplicativo

**Nunca use o perfil real para testar.** Aponte `FINANCAS_PROFILE` para uma pasta nova e use os dados de exemplo.

| Quero | Como |
|---|---|
| Desenvolver uma tela | `FINANCAS_PROFILE=<pasta> npm run dev` |
| Conferir a janela inteira | `npm run desktop:debug && npm run desktop:e2e -- <pasta de capturas>` e olhe as imagens |
| Gerar o instalador | `npm run desktop:build` → `target/release/bundle/nsis` |
| Falar com o MCP à mão | `FINANCAS_PROFILE=<pasta> target/debug/financas.exe --mcp` (uma mensagem JSON por linha) |

`desktop:debug` embute a interface; um `cargo build` simples abre a janela esperando o servidor de desenvolvimento.

## Backup e restauração
Leia `crates/app/src/backup.rs` e [o guia](../../../docs/backup.md). `cargo test -p finance-app backup` cobre chave errada,
arquivo alterado, destino ausente e perfil ocupado. Numa mudança de formato ou destino, confira também à mão: pasta
local, pendrive retirado no meio e pasta de rede; a última cópia válida tem de continuar abrindo.

## Diagnóstico
| Sintoma | Causa provável |
|---|---|
| "a chave deles não foi encontrada" | `keys.dpapi` ausente ou de outra conta do Windows: restaurar um backup com a chave de recuperação |
| Janela em branco em desenvolvimento | `npm run ui:dev` não está no ar (porta 1420) ou faltou `desktop:debug` |
| MCP: "Abra o Finanças uma vez" | o perfil ainda não existe |
| Uma ação age sem perguntar | alguém usou `window.confirm` em vez de `ask()` |
| Erro só na janela, nada nos testes | rode o e2e: ele coleta exceções do WebView2 |

Ao relatar, diga onde foi conferido: máquina de desenvolvimento, instalador, ou Windows limpo. Não são equivalentes.
