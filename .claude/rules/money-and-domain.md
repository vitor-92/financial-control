---
paths:
  - "crates/core/**/*.rs"
  - "crates/app/src/**/*.rs"
  - "crates/mcp/**/*.rs"
---
# Dinheiro e domínio

- Todo valor é `Cents` (inteiro) e o nome termina em `_cents`. `f64` só para razão, média ou rendimento, e volta a
  centavos com `round_half_up` na mesma expressão.
- Entrada vira centavos só em `core/money.rs` (`to_cents`, `parse_brl`). Nada de `* 100.0` espalhado: o hook barra.
- Sinal: negativo = saída. Gasto "positivo" em relatórios é `-amount_cents` (ver `core/cashflow.rs`).
- Estorno (entrada numa categoria de despesa) abate o gasto da categoria: não é receita.
- Transferência entre contas próprias e pagamento de fatura nunca são receita nem despesa.
  `investimentos` é poupança, não consumo.
- `crates/core` é puro: sem relógio (recebe `today`), sem IO, sem banco.
- Toda função pública do core tem teste no mesmo arquivo, com bordas: zero, negativo, mês de 28/29/31 dias,
  virada de ano, lista vazia.
- `api.rs` e tools MCP só validam, chamam o serviço e formatam.
