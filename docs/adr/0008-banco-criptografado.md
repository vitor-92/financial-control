# ADR-0008 — Banco e backups criptografados

- Status: aceito
- Data: 2026-12-22

## Contexto
O SQLite da versão web ficava legível em disco: qualquer programa, técnico ou cópia da pasta lia o extrato
inteiro. BitLocker não vem ligado em todo Windows Home.

## Decisão
- `finance.db` é criptografado por inteiro com **SQLite3 Multiple Ciphers** (formato SQLCipher 4), compilado
  junto por `crates/libsqlite3-sys`. Sem DLL externa e sem OpenSSL.
- Uma chave aleatória de 256 bits por perfil, guardada com a **DPAPI** do Windows: só a conta do usuário abre.
- Backup `.orcabackup`: imagem consistente do banco em AES-256-GCM com a **chave de recuperação**, que o usuário
  guarda fora do computador. É o mesmo formato da versão anterior, então as cópias antigas abrem.
- Cópia de segurança automática antes de migrar, restaurar ou atualizar. Se a cópia falha, a operação para.

## Alternativas descartadas
- *Pacote SQLCipher pronto do rusqlite*: exige OpenSSL no Windows, mais lento de compilar e de manter.
- *Senha digitada ao abrir*: protege mais contra quem já usa a conta do Windows, mas atrito diário leva a senhas
  fracas. Pode virar opção.

## Consequências
- Perdeu a conta do Windows **e** a chave de recuperação: os dados não voltam. Por isso o app insiste no backup.
- A criptografia não protege de um programa malicioso rodando na conta do usuário.
- Ferramentas comuns de SQLite não abrem o arquivo. Para exportar, use CSV por conta.
