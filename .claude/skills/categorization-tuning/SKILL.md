---
name: categorization-tuning
description: Limpa a caixa de revisão e reduz trabalho manual futuro - agrupa transações não revisadas ou mal categorizadas por estabelecimento, propõe regras em lote e aplica após confirmação. Use quando houver muitas transações para revisar ou categorias erradas recorrentes.
---
# Ajuste de categorização

1. `query_transactions` com `needsReview: true` (limite 200) e `list_rules`, `list_categories`.
2. Agrupe por estabelecimento normalizado (a mesma loja com descrições diferentes conta como um grupo).
3. Para cada grupo com **≥ 2 ocorrências**, proponha uma regra:
   `padrão · direção (saída/entrada) · categoria · renomear (opcional) · quantas transações afeta`.
   - Pix para pessoas: pergunte o que é (diarista, aluguel, reembolso de amigo) antes de sugerir.
   - Transferências entre contas próprias e pagamento de fatura → regra que oculta/categoriza como transferência.
   - Nunca proponha regra que sobreponha uma existente sem dizer qual.
4. Apresente a tabela de regras e **peça confirmação** (o usuário pode aprovar parcialmente).
5. Aplique com `create_rule` (`applyToExisting: true`). Grupos de 1 transação: `categorize_transactions`.
6. Finalize com `mark_reviewed` nas transações cuja categoria o usuário confirmou como correta.
7. Reporte: regras criadas, transações recategorizadas, quantas restam na caixa de revisão.
