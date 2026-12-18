# Sandbox da Pluggy

Com `PLUGGY_INCLUDE_SANDBOX=true`, o widget lista conectores de teste ("Pluggy Bank" / Sandbox).

| Cenário | Usuário | Senha | MFA |
|---|---|---|---|
| Conexão bem-sucedida | `user-ok` | `password-ok` | `123456` |
| Erros de execução simulados | `user-logged`, `user-locked`, `user-error` | `password-ok` | — |
| Banco mock Open Finance | `ralph.bragg@gmail.com` | `P@ssword01` | — |

Roteiro de teste ponta a ponta:
1. `docker compose up -d --build` → http://localhost:3000/contas → **Conectar banco**.
2. Escolha o conector Sandbox, use `user-ok` / `password-ok` / `123456`.
3. Ao concluir, o app importa na hora; confira `npm run db:status` (ou `docker compose run --rm cli db:status`).
4. Rode o sync de novo: deve dar `+0 novas` (idempotência).
