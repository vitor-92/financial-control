# Diagnóstico de sincronização

| Sintoma | Causa provável | Ação |
|---|---|---|
| `Pluggy credentials missing` | `.env` sem `PLUGGY_CLIENT_ID/SECRET` (ou container sem `env_file`) | preencher `.env`; no Docker, recriar o container |
| 401/403 no `pluggy:check` | credenciais erradas ou aplicação desativada | regenerar no dashboard.pluggy.ai |
| Status `partial` + `LOGIN_ERROR` | senha trocada / consentimento revogado | Contas → **Reconectar** (widget em modo update) |
| `OUTDATED` | banco instável ou consentimento expirado (`consentExpiresAt`) | reconectar; ver health do conector |
| Transação duplicada (uma PENDING + uma POSTED) | PENDING fora da janela de sobreposição | aumentar `syncOverlapDays` (settings) e sincronizar |
| Valores com sinal invertido | alguém usou `amount` direto | usar `signedAmountCents` |
| Compra no cartão no dia errado | usou `date` em vez de `purchaseDate` | ver `mapTransaction` |
| Categoria estranha | prefixo Pluggy não mapeado | ajustar `PLUGGY_PREFIX_MAP` + teste em `categories.test.ts`, ou criar regra |
| Sync não traz nada antigo | primeiro sync limitado a `initialSyncMonths` (12) | ajustar setting e apagar as transações da conta para refazer |

Comandos: `npm run db:status` · `npm run sync -- <itemId>` · tabela `sync_runs` (coluna `log`) guarda o
relatório de cada execução.

## Widget: "O id do conector especificado 200 não está disponível"
- A API (`GET /connectors`, até com connect token) lista o MeuPluggy, mas o **widget** aplica a seleção
  de conectores do time no Dashboard. Correção é do lado do usuário: Dashboard → Customização →
  Conectores → aba Conectores Diretos (grupo Pessoal) → ativar MeuPluggy, logado com a mesma conta do
  meu.pluggy.ai. Não há como contornar no código.
- Contas Meu Pluggy **não listam items** (`fetchAllItems` falha): por isso `syncAll` sem `itemIds`
  une a lista da Pluggy com as conexões já salvas localmente e segue se a listagem falhar.
- Items do MeuPluggy espelham o meu.pluggy.ai (atualiza a cada 24 h); a autorização dura 1 ano →
  depois `LOGIN_ERROR` / `USER_AUTHORIZATION_EXPIRED`; renovar = reconectar o MeuPluggy no widget.
