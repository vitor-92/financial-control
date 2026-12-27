# ADR-0010 — Servidor de Open Finance que não guarda dados

- Status: aceito
- Data: 2026-12-22

## Contexto
A Pluggy exige uma credencial de aplicação que não pode ir dentro de um programa distribuído. Alguém precisa
guardá-la, mas os dados bancários não podem ficar em servidor nosso.

## Decisão
`crates/gateway`, um processo Rust em contêiner **sem banco, sem volume e sem log de pedidos**:
- Repassa só o necessário (catálogo, token de conexão, uma conexão, contas, transações). Não lista conexões.
- Código de acesso `usuario.validade.assinatura` (HMAC-SHA256): validado sem consultar nada. É o esqueleto da licença.
- Cada conexão nasce com o usuário do código; o gateway confere o dono antes de repassar.
- Em memória, por minutos: chave da Pluggy, dono de cada conexão (ids) e contagem de pedidos por usuário.
- Quem tem credenciais próprias pode falar direto com a Pluggy e dispensar o servidor.

## Consequências
- Os dados **passam** pela memória do servidor. O texto do app diz isso; não prometemos que "nunca saem".
- Revogar antes da validade depende de `GATEWAY_REVOKED`; trocar `GATEWAY_SECRET` cancela todos os códigos.
- Precisa de HTTPS na frente (o compose só escuta em 127.0.0.1).
- Conexões criadas pela versão web não têm dono no gateway: é preciso reconectar.
