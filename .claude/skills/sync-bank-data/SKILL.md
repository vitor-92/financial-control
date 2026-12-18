---
name: sync-bank-data
description: Sincroniza as contas Open Finance (Pluggy) com o banco local e explica o resultado - novas transações, conexões com problema e o que fazer. Use quando o usuário pedir para atualizar/sincronizar os dados bancários.
argument-hint: "[itemId...] [--docker]"
allowed-tools: Bash(npm run sync*) Bash(npm run db:status*) Bash(docker compose run --rm cli *) Bash(docker compose ps*)
---
# Sincronizar dados bancários

Estado atual do banco local:
!`npm run --silent db:status 2>&1 || true`

Containers:
!`docker compose ps --format "{{.Service}}: {{.State}}" 2>&1 || true`

## Passos
1. Escolha o ambiente: se o serviço `app` aparece `running` acima (ou `$ARGUMENTS` contém `--docker`), use
   `docker compose run --rm cli sync $ARGUMENTS`; senão `npm run sync -- $ARGUMENTS` (sem `--docker`).
2. Rode o sync. Ele imprime uma linha por conta e um resumo final.
3. Se o status for `partial`, para cada conexão com `LOGIN_ERROR`/`OUTDATED`/`WAITING_*`, oriente:
   "Abra http://localhost:3000/contas e clique em **Reconectar** em <banco>". Nunca recrie o item.
4. Se `error`, aplique a tabela de diagnóstico da skill `pluggy-integration`
   (references/troubleshooting.md) e reporte a causa provável.
5. Rode `db:status` de novo e resuma em 3 linhas: novas transações, quantas aguardam revisão,
   pendências de conexão. Se houver transações para revisar, sugira `/categorization-tuning`.

Não mostre descrições ou valores de transações individuais neste resumo.
