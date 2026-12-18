# Checklist de fatia vertical

- [ ] Dinheiro em centavos ponta a ponta; conversão só na borda (form/MCP)
- [ ] `core` sem IO e com testes de borda (zero, negativo, virada de mês/ano)
- [ ] Serviço recebe `db` por parâmetro; teste de integração com `testDb()`
- [ ] UI e MCP usam o mesmo serviço (nenhum cálculo duplicado)
- [ ] Tool MCP anotada; escrita exige confirmação (`ask` no settings)
- [ ] Textos de UI em pt-BR; estados vazios com próximo passo
- [ ] Status com cor + ícone + rótulo; gráfico com tabela equivalente
- [ ] Migração gerada e revisada (se schema mudou), compatível com dados existentes
- [ ] `npm run check` verde; `npm run build` se mexeu em rotas/config
- [ ] `docs/product.md` atualizado
