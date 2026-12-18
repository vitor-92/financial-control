---
name: quality-gate
description: Gate de qualidade antes de dizer "pronto", commitar ou abrir PR - typecheck, lint, testes, build do Next, varredura de segredos/dados no diff e (opcional) build Docker. Use ao final de qualquer mudança de código.
argument-hint: "[--docker]"
allowed-tools: Bash(node .claude/skills/quality-gate/scripts/gate.mjs*) Bash(npm run *) Bash(docker compose build *)
---
# Gate de qualidade

Rode o script (ele para no primeiro estágio que falha e imprime só o essencial):

```
node .claude/skills/quality-gate/scripts/gate.mjs $ARGUMENTS
```

Estágios: `typecheck → lint → test → secret-scan → build` (+ `docker` com `--docker`).

- Falhou em typecheck/lint/test: corrija a causa, não silencie (`// @ts-ignore`, `eslint-disable`,
  `.skip` são proibidos sem justificativa escrita aprovada pelo usuário).
- Falhou no **secret-scan**: há credencial, `.env`, banco `.db` ou CPF/cartão no diff staged/não staged.
  Remova do diff; se já foi commitado, avise o usuário (rotacionar a credencial na Pluggy).
- Tudo verde: reporte a linha final do script ao usuário.
