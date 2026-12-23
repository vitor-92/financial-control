---
name: budget-planner
description: Sessão guiada para montar ou reajustar o plano financeiro do usuário - renda de referência, orçamentos por categoria a partir do histórico (50/30/20), reserva de emergência e metas com aporte mensal viável. Use quando o usuário quiser "montar um orçamento", "planejar", "começar a economizar" ou criar metas.
argument-hint: "[objetivo opcional, ex.: 'juntar 20 mil para viagem em 2027']"
---
# Planejador de orçamento e metas

Objetivo declarado: $ARGUMENTS

## 1. Diagnóstico (só leitura)
- `get_financial_overview` (mês atual) e `cashflow_history` (6 meses): renda média, custo de vida,
  taxa de poupança real.
- `get_budgets` → orçamentos atuais e **sugestões** (mediana de 3 meses por categoria).
- `detect_recurring` → custo fixo mensal. Reserva ideal = 6× custo fixo.
- `get_goals` → metas existentes e quanto já exigem por mês.

Mostre um quadro 50/30/20: atual vs. meta, em R$ e %.

## 2. Proposta
Monte UMA proposta coerente onde **renda = essenciais + estilo de vida + poupança/metas**:
- Orçamentos para as categorias de maior gasto variável (comece pelas sugestões; corte no máximo
  10–15% por categoria de estilo de vida — cortes agressivos não se sustentam).
- Reserva de emergência primeiro, se não existir.
- Para o objetivo declarado: valor, prazo e aporte mensal; se não couber, mostre o prazo viável.

## 3. Confirmação e execução
Apresente a proposta em tabela e **pergunte explicitamente** antes de gravar. Só após o "sim":
`set_budget` para cada orçamento, `create_goal` para cada meta. Reporte o que foi gravado e lembre que
tudo pode ser ajustado nas telas Orçamentos e Metas.
