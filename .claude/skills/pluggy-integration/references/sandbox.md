# Sandbox da Pluggy

Com **Mostrar instituições de teste** ligado em Configurações, o widget lista conectores de teste ("Pluggy Bank" / Sandbox).

| Cenário | Usuário | Senha | MFA |
|---|---|---|---|
| Conexão bem-sucedida | `user-ok` | `password-ok` | `123456` |
| Erros de execução simulados | `user-logged`, `user-locked`, `user-error` | `password-ok` | — |
| Banco mock Open Finance | `ralph.bragg@gmail.com` | `P@ssword01` | — |

Roteiro de teste ponta a ponta, num perfil descartável:
1. **Configurações → Open Finance**: credenciais, com as instituições de teste ligadas.
2. **Contas → Conectar instituição** → Pluggy Bank, `user-ok` / `password-ok` / `123456`.
3. Ao concluir, o app importa na hora: confira contas e transações.
4. Sincronize de novo: nenhuma transação nova (idempotência).
