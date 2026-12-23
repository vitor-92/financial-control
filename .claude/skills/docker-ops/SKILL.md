---
name: docker-ops
description: Operação do servidor de Open Finance em Docker - subir, ver logs, emitir e cancelar códigos de acesso, diagnosticar - e exportação dos dados da antiga versão web. Use para qualquer tarefa com contêiner deste projeto.
allowed-tools: Bash(docker compose ps*) Bash(docker compose logs *) Bash(docker compose build *) Bash(docker volume ls*)
---
# Operação Docker

Estado atual:
!`docker compose ps --format "table {{.Service}}\t{{.State}}\t{{.Status}}\t{{.Ports}}" 2>&1 || true`

Só o `gateway` roda em Docker. O aplicativo não: ele é instalado no Windows. Guia: `docs/servidor-open-finance.md`.

- Subir: `docker compose up -d --build` · saúde: `curl -s http://127.0.0.1:8080/health`
- Código de acesso: `docker compose run --rm gateway issue <usuario> <dias>`. O código é segredo: não o repita na conversa.
- Mexa **só** nos contêineres deste projeto. A máquina pode ter outros.
- O volume `finance-data` guarda o histórico da versão web. **Nunca** o remova sem o usuário confirmar que já importou
  (`docs/importar-da-versao-web.md`).

| Sintoma | Verifique |
|---|---|
| Contêiner reinicia | `docker compose logs gateway`: falta variável no `.env` ou `GATEWAY_SECRET` curto |
| 403 no app | código vencido, usuário em `GATEWAY_REVOKED` ou `GATEWAY_SECRET` trocado |
| 404 numa conexão antiga | ela não nasceu pelo gateway: reconectar o banco |
| `docker` não responde | Docker Desktop fechado; peça ao usuário antes de abrir, porque outros contêineres sobem junto |
