# Checklist de fatia vertical

- [ ] Dinheiro em centavos ponta a ponta; conversão só na entrada (`core/money.rs`)
- [ ] `core` sem IO nem relógio, com testes de borda (zero, negativo, virada de mês/ano)
- [ ] Janela e MCP usam o mesmo serviço (nenhum cálculo duplicado)
- [ ] Tool MCP anotada; escrita em `ask` no settings
- [ ] Tela em pt-BR; estado vazio com próximo passo; o que apaga ou substitui usa `ask()`
- [ ] Status com cor + ícone + rótulo; gráfico com tabela equivalente; cabe em 360 px
- [ ] Migração testada sobre dados existentes; tabela nova em `TABLES`
- [ ] Nada novo sai da máquina; se sair, a tela diz o quê e para onde, e há ADR
- [ ] `npm run check -- --window` verde
- [ ] `docs/product.md` atualizado
