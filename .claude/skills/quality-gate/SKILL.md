---
name: quality-gate
description: Gate de qualidade antes de dizer "pronto", commitar ou abrir PR - tipos, lint, formatação, clippy, testes Rust e de interface, varredura de segredos no diff e (opcional) janela de verdade e imagem Docker. Use ao final de qualquer mudança de código.
argument-hint: "[--window] [--docker]"
allowed-tools: Bash(node .claude/skills/quality-gate/scripts/gate.mjs*) Bash(npm run *) Bash(cargo *) Bash(docker compose build *)
---
# Gate de qualidade

```
node .claude/skills/quality-gate/scripts/gate.mjs $ARGUMENTS
```

Etapas: `segredos → interface, lint, testes JS e rustfmt (juntos) → clippy e testes Rust (juntos)` (+ `--window`, `--docker`).
Para na primeira que falha.

- Mexeu em `ui/`, `src-tauri/` ou `api.rs`: use `--window`. Mexeu em `crates/gateway` ou no Dockerfile: `--docker`.
- Falhou: corrija a causa. `#[allow]`, `#[ignore]`, `eslint-disable` e `@ts-ignore` só com justificativa escrita aprovada
  pelo usuário.
- Falhou em **segredos**: há credencial, `.env`, banco ou CPF/cartão no diff. Remova; se já foi commitado, avise o
  usuário para trocar a credencial na Pluggy.
- Tudo verde: reporte a linha final ao usuário.
