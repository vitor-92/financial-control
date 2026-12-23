---
paths:
  - "crates/app/src/db.rs"
  - "crates/app/src/vault.rs"
  - "crates/app/src/backup.rs"
  - "crates/app/migrations/**"
---
# Banco, cofre e backup

- Migração = arquivo novo em `crates/app/migrations/` + entrada no fim de `MIGRATIONS` (`db.rs`). Nunca edite uma
  que já saiu: bancos de usuários contam quantas aplicaram. Procedimento: skill `db-migration`.
- Precisa servir a dados existentes: coluna nova = nullable ou com default. Tabela nova com dado do usuário entra
  em `TABLES`, senão fica fora de restauração e importação.
- Convenções: dinheiro `*_cents INTEGER`; datas `TEXT YYYY-MM-DD`; instantes em ISO UTC; booleanos `INTEGER` 0/1.
- Escrita composta passa por `db.write(|t| …)`: ou grava tudo, ou nada.
- Chave, chave de recuperação e credenciais andam em `Zeroizing` e vão a disco só por `vault::save`. Nunca em
  mensagem de erro, log ou argumento de processo.
- Arquivo que substitui outro usa `write_atomically`. Backup é conferido antes de ganhar o nome final.
- O formato `ORCAFIN` v1 é contrato com backups já gravados: mudou, nova versão, e a antiga continua abrindo.
- Nunca teste no perfil real (`%LOCALAPPDATA%\FinancasDados`): `tempfile` nos testes, `FINANCAS_PROFILE` à mão.
