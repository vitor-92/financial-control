# ADR-0001 — Local-first com SQLite

- Status: aceito · execução atualizada pelo ADR-0008 e 0009: SQLite continua, agora criptografado e acessado por Rust
- Data: 2026-12-17

## Contexto
O app lida com extratos bancários completos (Open Finance via Pluggy). É uso pessoal, de um único
usuário, numa única máquina. Dados financeiros são o tipo de dado que o usuário menos quer ver numa
nuvem de terceiros, e o produto precisa funcionar offline depois do sync.

## Decisão
- Persistência em **SQLite** (arquivo único, modo WAL) via `better-sqlite3` + **Drizzle ORM**.
- Migrações geradas pelo `drizzle-kit` em `drizzle/` e aplicadas **automaticamente no boot**
  (`openDatabase`), junto com o seed idempotente das categorias de sistema.
- Todo serviço recebe `db: DB` por parâmetro. Testes usam `openDatabase(":memory:")` — mesmo schema,
  mesmas migrações, sem mocks.
- Em Docker, um volume nomeado (`finance-data`) é compartilhado por app, CLI e MCP.

## Consequências
- (+) Zero infraestrutura, backup = copiar um arquivo (com `VACUUM INTO` ou checkpoint do WAL).
- (+) Consultas síncronas e rápidas; o volume de dados pessoais (dezenas de milhares de linhas) é trivial.
- (+) Testes de integração reais em milissegundos.
- (−) Um único escritor por vez; aceitável para um usuário. Processos que escrevem precisam estar no
  mesmo kernel (por isso app/CLI/MCP rodam no mesmo host Docker, nunca em bind mount de rede).
- (−) Multiusuário/nuvem exigiria trocar o driver — fora do escopo (ver `docs/product.md`).

## Alternativas rejeitadas
- **Postgres em container**: mais um serviço para operar sem ganho real para um usuário.
- **Arquivos JSON**: sem transações, sem consultas, sem migrações.
