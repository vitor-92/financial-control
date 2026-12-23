---
name: sync-bank-data
description: Sincroniza as contas Open Finance (Pluggy) com o banco local e explica o resultado - novas transações, conexões com problema e o que fazer. Use quando o usuário pedir para atualizar/sincronizar os dados bancários.
---
# Sincronizar dados bancários

1. `list_accounts` (MCP `financas`): veja as conexões e o estado de cada uma.
2. `sync_bank_data`, depois da confirmação do usuário.
3. Conexão com `LOGIN_ERROR`, `OUTDATED` ou `WAITING_*`: oriente "No Finanças, abra **Contas** e clique em
   **Reconectar** em <banco>". Nunca recrie a conexão: duplica as transações.
4. Erro geral: use a tabela de diagnóstico da skill `pluggy-integration` (references/troubleshooting.md).
5. Resuma em 3 linhas: novas transações, quantas aguardam revisão, pendências. Se houver o que revisar, sugira
   `/categorization-tuning`.

Não mostre descrições ou valores de transações individuais neste resumo.

MCP indisponível? O usuário precisa ter aberto o Finanças uma vez e registrado o comando que aparece em
**Configurações**. Pelo app: **Contas → Sincronizar**.
