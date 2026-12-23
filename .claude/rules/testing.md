---
paths:
  - "crates/**/*.rs"
  - "ui/**/*.test.ts"
  - "ui/e2e/**"
---
# Testes

- Banco real em memória (`Db::in_memory()`: migrado + categorias). Sem mocks de banco.
- Rede sempre falsa: servidor em `127.0.0.1` dentro do teste.
- Datas fixas (passe `today`). Valores em centavos legíveis: `1_234_56` = R$ 1.234,56.
- Teste o que o usuário vê, não detalhes internos.
- Teste falhou por expectativa errada? Prove com a conta à mão antes de mudar o código.
- `#[ignore]` só para o que gasta recurso externo (hoje: a chamada real ao Claude CLI). Diga como rodar.
- O teste da janela (`ui/e2e/smoke.mjs`) usa perfil descartável e pega o que os outros não veem: erro ao trocar de
  tela, confirmação que não espera, tela estreita. Mudou um fluxo principal, acrescente o passo.
