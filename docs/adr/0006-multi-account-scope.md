# ADR-0006 — Várias instituições e escopo de visualização

- Status: aceito
- Data: 2026-12-18

## Contexto
O usuário conecta várias instituições (banco, cartão, corretora, mais de um CPF/CNPJ) e quer ver
**tudo junto ou uma conta por vez**. Ao conectar, ele precisa escolher *qual* instituição — e o
catálogo disponível depende do plano da Pluggy (apps de teste só enxergam sandbox + MeuPluggy).

## Decisão
**Conexão**
- Seletor próprio de instituição (`BankPicker`): `GET /api/pluggy/connectors` lista o catálogo
  (cache de 6 h em memória, só metadados públicos), agrupado por seção (recomendado, bancos, PJ,
  investimentos, teste), busca sem acento, populares primeiro, "já conectado" marcado.
- A escolha abre o widget já na instituição (`selectedConnectorId` + `connectorIds`); credenciais
  continuam só na Pluggy. Sem limite de conexões; cada uma é um grupo de contas.
- Organização/agrupamento é puro e testado (`integrations/pluggy/connectors.ts`); nada de
  disponibilidade é fixado no código.

**Escopo**
- Um escopo global `all | conn:<id> | acc:<id> | manual` (`core/scope.ts`), guardado num cookie
  httpOnly pela action `setScopeAction` e resolvido por requisição (`server/scope.ts`). Chave
  inválida/obsoleta (conta oculta, conexão removida) cai em `all`.
- Serviços de leitura aceitam `AccountFilter { accountIds }`; `null` = todas as visíveis,
  `[]` = nenhuma. Um filtro de conta na tela só **estreita** o escopo (`intersectAccounts`).
- **Movimentação é escopada**: visão geral, transações, revisão, relatórios, recorrentes,
  patrimônio, resumo por conta.
- **Planos são consolidados**: orçamentos, metas, 50/30/20 e "seguro para gastar" somam sempre
  todas as contas — um orçamento de "Mercado" vale para qualquer cartão. Quando há escopo ativo,
  essas telas dizem isso explicitamente (`ConsolidatedNotice`) em vez de misturar números.
- O MCP aceita o mesmo `scope` nas tools de leitura e `list_accounts` devolve as chaves — agente e
  tela continuam lendo os mesmos números (ADR-0004).

## Consequências
- (+) Escopos somam ao consolidado (testado: soma por instituição = total).
- (+) A escolha persiste entre páginas e recarregamentos sem poluir URLs.
- (−) Cookie é por navegador; links compartilhados não carregam o escopo (uso local, aceitável).
- (−) Orçamento por conta não existe; se for pedido, vira um campo opcional `accountIds` no orçamento.
