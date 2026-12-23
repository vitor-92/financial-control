# ADR-0009 — Aplicativo de Windows em Rust

- Status: aceito
- Data: 2026-12-22
- Substitui: a parte de execução dos ADRs 0001, 0004 e 0005 (Next.js, Drizzle, Docker para o app)

## Contexto
O produto passou de site local em Docker para programa de computador: instalar com dois cliques, dados no PC do
usuário, funcionar sem internet. A primeira tentativa empacotava Node + Next dentro da janela: dois processos,
uma porta local aberta e um pacote pesado para mostrar as mesmas telas.

## Decisão
- **Tauri 2** com a interface React existente, agora estática (Vite), e **toda a lógica em Rust**.
- Um comando, `call(nome, argumentos)`, em vez de um comando Tauri por ação: o contrato é testado sem janela e o
  MCP usa os mesmos serviços.
- O mesmo executável com `--mcp` é o servidor MCP.
- A interface não conversa com a internet: a política de conteúdo libera só o widget da Pluggy.

## Alternativas descartadas
- *Interface também em Rust* (egui, Dioxus): reescreveria telas e gráficos já validados, com acessibilidade pior.
- *Manter o núcleo em TypeScript*: dois idiomas para a mesma regra de dinheiro.

## Consequências
- Sem porta aberta, sem Node instalado, um processo.
- Só Windows por enquanto: o cofre usa DPAPI. Outro sistema exige outro `vault::os`.
- `window.confirm` não serve: o plugin de diálogo o troca por uma função assíncrona. Use `ask()` (o lint barra).
