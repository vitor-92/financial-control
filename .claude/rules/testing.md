---
paths:
  - "**/*.test.ts"
  - "src/test/**"
---
# Testes

- Vitest. Banco real em memória via `testDb()` (migrado + categorias). Nada de mocks de Drizzle.
- Pluggy sempre falso: `fakePluggy({ items, accounts, transactions })` + builders `pluggyTx()` etc.
- Datas fixas nos testes (passe `today`); nunca dependa do relógio, exceto quando o teste é sobre "hoje".
- Valores em centavos com separador `_` legível: `1_234_56` = R$ 1.234,56.
- Teste comportamento observável (o que o usuário/UI vê), não detalhes internos.
- Um teste que falha por expectativa errada: prove com o cálculo à mão antes de mudar o código.
