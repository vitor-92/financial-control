---
paths:
  - "src/app/**/*.tsx"
  - "src/components/**/*.tsx"
  - "src/app/globals.css"
---
# UI

- Server Components por padrão; `"use client"` só para interatividade (forms, selects, gráficos).
- Mutação = server action em `src/app/actions.ts` (fina: parse → serviço → `revalidatePath`) consumida
  via `useAction()`. Sem fetch para a própria API, exceto o fluxo do widget Pluggy.
- Cores só por tokens (`bg-surface`, `text-ink-2`, `bg-series-1`…) definidos em `globals.css`, com
  dark mode. Nada de hex solto em componentes (exceto cor de categoria vinda do banco).
- Status (orçamento/meta) = cor + ícone + rótulo, via `<StatusPill>`; nunca só cor.
- Gráficos: uma escala por gráfico; séries categóricas usam `--series-1..3` (paleta validada para
  daltonismo); magnitude por categoria = uma única cor. Todo gráfico tem tabela equivalente acessível.
- Valores com `<Money cents>`; entradas recebem "+" e cor de sucesso.
- Textos em pt-BR, tom direto. Estados vazios sempre explicam o próximo passo.
- Mobile: layout funciona em 360px sem scroll horizontal da página (tabelas rolam dentro do card).
