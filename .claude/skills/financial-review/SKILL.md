---
name: financial-review
description: Revisão financeira mensal completa com base nos dados reais do usuário (via MCP orca-finance) - resultado do mês, categorias que fugiram do padrão, orçamentos, metas, assinaturas e 3 ações concretas. Use quando o usuário pedir revisão/fechamento/balanço do mês ou "como estão minhas finanças".
argument-hint: "[YYYY-MM]"
context: fork
agent: financial-analyst
---
Faça a revisão financeira do mês **$ARGUMENTS** (se vazio, use o último mês fechado).

## Coleta (ferramentas orca-finance)
1. `get_financial_overview` do mês e do mês anterior.
2. `cashflow_history` (6 meses) para tendência da taxa de poupança.
3. `spending_by_category` → as 3 maiores variações absolutas vs. mês anterior; para cada uma,
   `query_transactions` filtrando a categoria para achar as transações responsáveis.
4. `get_budgets` e `get_goals`.
5. `detect_recurring` (inclua inativas) → assinaturas e custo fixo.

## Relatório (pt-BR, markdown, máx. ~350 palavras)
### Resultado
Receitas, despesas, investido, taxa de poupança — e a tendência de 6 meses em uma frase.
### O que mudou
As 3 variações com causa concreta (estabelecimento/data/valor).
### Orçamentos e metas
Só os que estão em risco, com o número que importa (projeção, aporte necessário).
### Custo fixo
Total mensal recorrente e qualquer assinatura que pareça esquecida.
### 3 ações
Ordenadas por impacto em R$/mês, cada uma executável (o que fazer, onde, quanto economiza).
Se uma ação for criar regra/orçamento/meta, descreva a chamada sugerida — o agente principal
pedirá confirmação ao usuário antes de executar.
