---
name: db-migration
description: Procedimento seguro para mudar o banco SQLite - escrever a migração, registrar, testar sobre dados existentes e conferir backup e restauração. Use sempre que uma tabela, coluna ou índice mudar.
allowed-tools: Bash(cargo test *) Bash(ls *)
---
# Migração de banco

Migrações existentes:
!`ls crates/app/migrations`

1. Crie `crates/app/migrations/NNNN_verbo_objeto.sql` seguindo `.claude/rules/database.md`. Coluna nova em tabela com
   dados: nullable ou com default. O SQLite não muda tipo de coluna: recrie a tabela copiando os dados, com as
   chaves estrangeiras e os índices de volta.
2. Acrescente o arquivo **no fim** de `MIGRATIONS` em `crates/app/src/db.rs`.
3. Tabela nova com dado do usuário? Inclua em `TABLES`, com os pais antes dos filhos.
4. Teste em `db.rs`: banco na versão anterior **com dados** → abre → dados intactos e coluna nova com o valor certo.
5. `cargo test -p finance-app` (cobre migração, backup, restauração e importação da versão web).
6. O app faz uma cópia de segurança antes de migrar o perfil do usuário; se ela falha, nada migra. Não contorne.
7. Nunca edite nem apague uma migração já commitada: crie outra.
