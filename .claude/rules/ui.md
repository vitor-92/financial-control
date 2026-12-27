---
paths:
  - "ui/src/**/*.tsx"
  - "ui/src/globals.css"
---
# UI

- Ler: `useScreen("tela", args)` (`null` = carregando → `<Loading />`). Agir: `run("acao", campos)` por
  `useAction()`. Só `lib/backend.ts` chama o Rust.
- Nenhuma conta com dinheiro na interface: o número vem pronto. Campos vão como texto, o Rust converte e valida.
- Confirmação: `await ask(texto, "Verbo")`. `window.confirm` é proibido: o Tauri o troca por uma função assíncrona
  e `if (confirm(…))` é sempre verdadeiro.
- Efeito que chama API do navegador usa chaves: `useEffect(() => { … }, [])`. Um valor devolvido vira "limpeza".
- Endereços: `Link`/`navigate` de `lib/router`; filtros ficam no endereço para o Voltar funcionar.
- Cores só por tokens (`bg-surface`, `text-ink-2`, `bg-series-1`…) de `globals.css`, com tema escuro.
- Status = cor + ícone + rótulo (`<StatusPill>`), nunca só cor. Valores com `<Money cents>`.
- Gráfico: uma escala; séries com `--series-1..3`; magnitude por categoria = uma cor; sempre com tabela equivalente.
- Textos em pt-BR, tom direto. Estado vazio explica o próximo passo.
- Funciona em 360 px sem rolagem lateral: grade começa com `grid-cols-1`; tabela rola dentro do card.
