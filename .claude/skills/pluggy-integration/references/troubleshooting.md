# Diagnóstico de sincronização

| Sintoma | Causa provável | Ação |
|---|---|---|
| "Open Finance não configurado" | sem credencial nem código de acesso no perfil | Configurações → Open Finance |
| 401/403 ao salvar a configuração | credencial errada, código vencido ou revogado | regenerar no dashboard.pluggy.ai ou emitir outro código |
| Status `partial` + `LOGIN_ERROR` | senha trocada / consentimento revogado | Contas → **Reconectar** (widget em modo update) |
| `OUTDATED` | banco instável ou consentimento expirado (`consentExpiresAt`) | reconectar; ver health do conector |
| Transação duplicada (uma PENDING + uma POSTED) | PENDING fora da janela de sobreposição | aumentar a sobreposição em `sync.rs` e sincronizar |
| Valores com sinal invertido | alguém usou `amount` direto | usar a conversão de `pluggy.rs` |
| Compra no cartão no dia errado | usou `date` em vez de `purchaseDate` | ver a conversão em `pluggy.rs` |
| Categoria estranha | prefixo Pluggy não mapeado | ajustar o mapa em `core/categories.rs` com teste, ou criar regra |
| Sync não traz nada antigo | o primeiro sync busca só os últimos meses | importar o extrato antigo (CSV/OFX) |

A tabela `sync_runs` guarda o resultado de cada execução.

## Widget: "O id do conector especificado 200 não está disponível"
- A API (`GET /connectors`, até com connect token) lista o MeuPluggy, mas o **widget** aplica a seleção
  de conectores do time no Dashboard. Correção é do lado do usuário: Dashboard → Customização →
  Conectores → aba Conectores Diretos (grupo Pessoal) → ativar MeuPluggy, logado com a mesma conta do
  meu.pluggy.ai. Não há como contornar no código.
- Contas Meu Pluggy **não listam items** (`GET /v2/items` falha): por isso o sync geral
  une a lista da Pluggy com as conexões já salvas localmente e segue se a listagem falhar.
- Items do MeuPluggy espelham o meu.pluggy.ai (atualiza a cada 24 h); a autorização dura 1 ano →
  depois `LOGIN_ERROR` / `USER_AUTHORIZATION_EXPIRED`; renovar = reconectar o MeuPluggy no widget.
