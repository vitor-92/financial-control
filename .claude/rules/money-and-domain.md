---
paths:
  - "src/core/**/*.ts"
  - "src/server/**/*.ts"
  - "mcp/**/*.ts"
---
# Dinheiro e domínio

- Todo valor monetário é `number` inteiro em centavos (`Cents`). Nomes terminam em `Cents`.
- Conversão SÓ por `toCents` (decimal → centavos) e `parseBRL` (texto pt-BR). Nunca `parseFloat`,
  `Number(x) * 100` ou `toFixed` para cálculo — a regra de lint `no-restricted-globals` barra `parseFloat`.
- Divisões que geram centavos fracionários: `Math.round` explícito, ou `allocate()` quando a soma
  precisa bater exatamente (ex.: dividir parcelas).
- Sinal: negativo = saída. Gasto "positivo" em relatórios é `-amountCents` (ver `core/cashflow.ts`).
- Estorno (entrada numa categoria de despesa) abate o gasto da categoria — não é receita.
- `transfer` (entre contas próprias, pagamento de fatura) nunca é receita nem despesa.
  `investimentos` é poupança, não consumo.
- `src/core` é puro: sem `Date.now()` implícito (receba `today` como parâmetro com default),
  sem IO, sem import de `server/`, `db/client`, Next ou SDKs.
- Toda função exportada de `src/core` tem teste em `*.test.ts` ao lado, incluindo bordas:
  zero, negativo, mês de 28/29/31 dias, virada de ano.
