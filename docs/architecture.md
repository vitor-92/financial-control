# Arquitetura

```
┌───────────────────── Computador do usuário ─────────────────────┐
│  Janela (Tauri + WebView2)            Claude Code / Desktop      │
│   interface React em ui/               └─ MCP por stdio          │
│        │ call(nome, argumentos)             │ Financas.exe --mcp │
│        ▼                                    ▼                    │
│   src-tauri ─────────▶ crates/app ◀──── crates/mcp               │
│                         │      │                                 │
│             crates/core ◀┘      ├─▶ finance.db (criptografado)   │
│              (puro)             ├─▶ *.dpapi   (chaves, Windows)  │
│                                 ├─▶ backups .orcabackup          │
│                                 └─▶ CLI do Claude (só o texto)   │
└──────────────────────────────────┬──────────────────────────────┘
                                   │ HTTPS
              crates/gateway (Docker, sem banco) ──▶ api.pluggy.ai
              ou direto, com credenciais próprias ─▶ api.pluggy.ai
```

## Camadas
| Camada | Responsabilidade | Pode importar |
|---|---|---|
| `crates/core` | Regras financeiras puras e determinísticas | nada do projeto |
| `crates/app` | Banco, cofre, backup, sync, extratos, assistente e o contrato `api::call` | `core` |
| `crates/mcp`, `src-tauri` | Adaptadores: protocolo MCP e janela | `app` |
| `ui` | Mostrar e perguntar. Nenhuma conta com dinheiro | só `lib/backend.ts` fala com o Rust |
| `crates/gateway` | Repassar Open Finance com as nossas credenciais | nada do projeto |

Todo serviço recebe a conexão por parâmetro: o app usa o arquivo criptografado, os testes usam
`Db::in_memory()` com as mesmas migrações, sem mocks.

## Contrato único
`crates/app/src/api.rs` responde a tudo que a janela pede: telas (`overview`, `transactions`…) e ações
(`budget_save`, `sync`…). Os campos chegam como foram digitados; o Rust valida e converte. A interface usa
`useScreen(nome)` para ler e `run(nome, campos)` para agir, e recarrega ao voltar o foco, porque o Claude pode
ter mudado algo pelo MCP.

## Perfil local
`%LOCALAPPDATA%\FinancasDados` (ou `FINANCAS_PROFILE`):

| Arquivo | Conteúdo |
|---|---|
| `finance.db` | SQLite criptografado inteiro (ADR-0008) |
| `keys.dpapi` | chave do banco e chave de recuperação, abertas só pela conta do Windows |
| `bank.dpapi`, `assistant.dpapi` | credenciais, quando configuradas |
| `backup.json`, `backups/` | agenda e cópias de segurança automáticas (antes de migrar, restaurar ou atualizar) |

## Fluxo de dados bancários
1. **Conectar instituição** → catálogo → token de 30 min → widget oficial da Pluggy. O app nunca vê a senha.
2. `sync`: por conta, busca desde o último dia menos uma sobreposição; transações novas passam por
   `categorize` (regras → fatura → mapa da Pluggy → padrão); existentes recebem só campos do banco; pendentes
   que sumiram da janela são removidas. Cada execução grava um `sync_runs`.
3. Pelo gateway, o pedido leva um código de acesso assinado; ele confere a quem a conexão pertence, repassa a
   resposta e esquece (ADR-0010).

## Decisões
Em `docs/adr/`: local-first (0001), centavos (0002), sync por cursor (0003), MCP sobre serviços (0004), sistema
de agentes (0005), várias instituições (0006), assistente com LLM (0007), banco criptografado (0008), app em Rust
(0009), servidor que não guarda dados (0010).
