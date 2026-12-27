# Servidor de Open Finance

Repassa os pedidos do app à Pluggy com a credencial da aplicação. Não tem banco, volume nem log de pedidos
([ADR-0010](adr/0010-gateway-sem-dados.md)). Para uso pessoal ele é opcional: em **Configurações → Open Finance** dá
para usar as suas próprias credenciais da Pluggy.

## Subir
1. Copie `.env.example` para `.env` e preencha `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `GATEWAY_SECRET`
   (32 caracteres aleatórios ou mais).
2. `docker compose up -d --build` e confira `http://127.0.0.1:8080/health`.
3. `docker compose run --rm gateway issue vitor 365` imprime um código de acesso. Ele vai em **Configurações → Open
   Finance → Código de acesso**, com o endereço do servidor.

Fora do seu computador, ponha HTTPS na frente (Caddy, Cloudflare Tunnel, o balanceador da hospedagem). O app só
aceita `http://` para endereços da própria máquina.

## Cancelar um acesso
Ponha o usuário em `GATEWAY_REVOKED` e recrie o contêiner. Trocar `GATEWAY_SECRET` cancela todos os códigos.
