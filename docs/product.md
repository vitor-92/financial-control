# Produto

## Visão
Um gestor financeiro pessoal **local-first** para o Brasil: os dados chegam sozinhos via Open Finance
(Pluggy) ou por extrato, ficam criptografados só no computador do usuário, e a experiência combina o melhor dos apps mais bem avaliados
— com um copiloto de IA que lê os mesmos números que a tela mostra.

## Benchmark — o que pegamos de cada referência

| Referência | Por que é bem avaliado | O que adotamos aqui |
|---|---|---|
| **Monarch Money** | categorização + regras, visão consolidada, metas | Regras com prioridade, criadas a partir de uma transação ("sempre categorizar assim"); aplicação retroativa; metas ligadas a contas |
| **Copilot Money** (Apple Design Award) | caixa de revisão, recorrências, UI limpa | **Caixa de revisão** para transações novas/incertas; tela de **Recorrentes** com próxima cobrança; números grandes e legíveis |
| **YNAB** | orçamento com propósito, rollover | Orçamento por categoria com **rollover** (sobra e estouro acumulam); ritmo do mês (marca de "onde deveria estar hoje") |
| **Mobills / Organizze** (líderes no Brasil) | cartão de crédito, parcelas, pt-BR | Parcelas visíveis (2/10), cartão como passivo, Pix e transferências tratados à parte, linguagem e moeda locais |
| **Regra 50/30/20** | simplicidade de planejamento | Grupos de categoria = essenciais / estilo de vida / poupança; tela de Planejamento compara real × meta |

## Funcionalidades

- **Várias instituições**: "Conectar instituição" pergunta *qual* (busca, populares, Open Finance, já conectadas),
  e abre o widget oficial direto nela; o app nunca vê a senha. Sem limite de conexões; reconexão em modo update.
- **Visualizando: tudo junto ou uma conta por vez** (barra lateral): todas as contas, uma instituição, uma conta
  ou só as manuais. Vale para visão geral, transações, relatórios e recorrentes; orçamentos, metas e
  planejamento são sempre consolidados (e avisam isso). → ADR-0006
- **Contas organizadas por instituição**: saldo líquido por banco, apelido por conta, sincronizar só um banco,
  ocultar conta dos relatórios, resumo "por conta" com entradas/saídas do mês.
- **Sync incremental e idempotente** (botão e MCP) com janela de sobreposição para pendentes.
- **Extratos**: importa CSV e OFX dos bancos brasileiros numa conta manual, sem duplicar; exporta CSV.
- **Seus dados, seu computador**: banco criptografado, backup criptografado agendado em pendrive, HD externo ou
  pasta de rede, chave de recuperação e restauração com prévia. → ADR-0008
- **Categorização em camadas**: regra do usuário > categoria da Pluggy mapeada > padrão; incertas vão para revisão.
- **Categorizar com IA**: pedido em português → prévia das transações afetadas → confirmação → aplica e cria
  regra para as próximas. Usa o Claude Code instalado, com o login do usuário (ou uma chave de API). O modelo vê só
  o texto e o catálogo de categorias. → ADR-0007
- **Categorias**: renomear, recolorir, mudar de grupo (padrão: dentro do mesmo tipo) e criar categorias próprias.
- **Transações**: busca, filtros (categoria, conta agrupada por banco, entradas/saídas), recategorização inline, ocultar dos relatórios, criar regra a partir da linha.
- **Orçamentos**: limite mensal, rollover, status (no ritmo / atenção / estourado) com projeção de fim de mês
  e valor diário disponível; sugestões pela mediana dos últimos 3 meses.
- **Metas**: valor, prazo, aporte necessário/mês, ritmo real dos últimos 3 meses, previsão de conclusão;
  progresso manual ou espelhando o saldo de uma conta.
- **Recorrentes**: assinaturas, contas e salário detectados automaticamente; custo fixo mensal; séries que pararam.
- **Planejamento**: 50/30/20, **"seguro para gastar"** (renda − gasto − contas a vencer − metas),
  reserva de emergência ideal (6× custo fixo) e simulação com rendimento.
- **Relatórios**: fluxo de caixa 12 meses (gráfico + tabela), gastos por categoria com variação mensal, patrimônio líquido.
- **Copiloto (MCP)**: o Claude responde "quanto gastei com delivery?", faz revisão mensal, propõe regras
  em lote e monta orçamento — lendo os mesmos serviços da UI, com escrita sempre confirmada.

## Semântica dos números (fonte única: `crates/core/src/cashflow.rs`)
- **Despesa** = categorias de consumo; estornos abatem a própria categoria.
- **Investido** = aportes (categoria Investimentos) — contam como poupança, não gasto.
- **Transferências** entre contas próprias e **pagamento de fatura** não são receita nem despesa
  (a compra já foi contada no cartão).
- **Taxa de poupança** = (receitas − despesas) / receitas.

## Fora do escopo (por ora)
Multiusuário, webhooks, investimentos detalhados por ativo, iniciação de pagamentos, macOS e Linux, cobrança de
assinatura e certificado de assinatura do Windows.

## Próximos passos
**Backup gerenciado pago**, como serviço separado: recebe o mesmo arquivo já criptografado e nunca a chave ·
faturas de cartão (`/bills`) com previsão da próxima fatura · investimentos (`/investments`) no patrimônio ·
orçamento flexível (fixo vs. variável, estilo Monarch) · alertas locais (orçamento em risco) ·
assistente também pelo Codex.
