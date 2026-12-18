# ADR-0002 — Dinheiro em centavos inteiros e datas locais

- Status: aceito
- Data: 2026-12-17

## Contexto
A Pluggy entrega `amount` como float positivo e um `type` (`DEBIT`/`CREDIT`), e datas como timestamps
ISO em UTC. Somar floats gera centavos fantasmas (`0.1 + 0.2`), e converter "meia-noite UTC" para o fuso
de São Paulo joga a transação para o dia anterior — e às vezes para o mês anterior, o que quebra
orçamentos.

## Decisão
- Todo valor monetário é **inteiro em centavos**, com sinal: **negativo = saiu dinheiro**.
  Colunas terminam em `_cents`; o tipo é `Cents`.
- Floats só existem nas bordas (API da Pluggy, formulários, entrada do MCP em reais) e são convertidos
  imediatamente com `toCents` / `parseBRL` (`src/core/money.ts`). Saída formatada com `formatBRL`.
- O sinal vem de `type`, não do sinal de `amount` (`signedAmountCents` no mapper).
- Datas são strings **`YYYY-MM-DD` no calendário local**. Timestamps viram data só via `toLocalDate`,
  que trata meia-noite UTC como data pura. Para cartão, a data é a da compra (`purchaseDate`).
- Lint e hook `post-edit-check` sinalizam `parseFloat`, `* 100` e relógio (`Date.now`) em `src/core`.

## Consequências
- (+) Somas exatas; divisões explícitas (`allocate` distribui resto sem perder centavo).
- (+) Comparações de data são comparações de string; meses são prefixos.
- (−) Toda borda precisa lembrar de converter — mitigado por tipos, regras em `.claude/rules/` e hooks.
