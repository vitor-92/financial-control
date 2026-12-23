# Trazer os dados da versão web

A versão web (Docker) guardava tudo no volume `financial-control_finance-data`. Ele continua intacto: nada neste
repositório o apaga. O arquivo `data\finance.db` do projeto só era usado sem Docker e pode conter apenas a
demonstração.

1. Abra o Docker Desktop e gere uma cópia numa pasta sua. No PowerShell:

   ```powershell
   $destino = "$env:USERPROFILE\financas-web"
   New-Item -ItemType Directory -Force $destino | Out-Null
   docker run --rm -v financial-control_finance-data:/data -v "${destino}:/out" node:24-bookworm-slim node -e "new (require('node:sqlite').DatabaseSync)('/data/finance.db').exec('VACUUM INTO \x27/out/financas-web.db\x27')"
   ```

   Se o nome do volume for outro, veja em `docker volume ls`. O comando só lê os seus dados.
2. No app: **Configurações → Restaurar ou importar → Importar da versão web** e escolha `financas-web.db`.
   Confira as quantidades e confirme. Se o app já tiver dados, uma cópia deles é guardada antes.
3. **Conexões com bancos**: com credenciais próprias da Pluggy, continuam valendo. Pelo servidor do Finanças,
   reconecte cada banco.
4. Conferiu os números? Apague `financas-web.db`: esse arquivo **não** é criptografado.
