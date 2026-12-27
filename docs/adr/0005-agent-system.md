# ADR-0005 — Sistema de agentes em camadas

- Status: aceito · execução atualizada pelo ADR-0009: mesmas camadas; `.claude/` é a única fonte e o `AGENTS.md` aponta para ela
- Data: 2026-12-17

## Contexto
O repositório é desenvolvido com o Claude Code e também usado por ele (copiloto financeiro). Um único
CLAUDE.md gigante custaria tokens em toda conversa e diluiria as regras importantes; instruções sozinhas
não garantem que segredos e dados bancários fiquem protegidos.

## Decisão
Separar o conhecimento pelo **momento em que ele é necessário** e pelo **poder mínimo**:

| Camada | Mecanismo | Conteúdo |
|---|---|---|
| Sempre | `CLAUDE.md` (curto) | mapa, comandos, 7 regras de ouro, roteamento |
| Por caminho | `.claude/rules/*.md` com `paths:` | dinheiro, Pluggy, banco, UI, testes |
| Por intenção | `.claude/skills/*` | procedimentos e conhecimento denso com `references/` |
| Por papel | `.claude/agents/*` | persona + checklist + ferramentas mínimas + modelo adequado |
| Determinístico | `.claude/hooks/*` + `permissions` | segredos, PII, heurísticas de dinheiro, contexto da sessão |
| Dados | `.mcp.json` | `orca-finance` (dados locais) e `pluggy-docs` (documentação oficial) |

Princípios:
- Revisores (`code-reviewer`, `security-auditor`) e o `financial-analyst` **não escrevem**.
- Modelo por papel: julgamento → modelo mais capaz; execução bem especificada → modelo mais rápido.
- Memória do analista é `local` (fora do git); memória de engenharia é `project`.
- Orquestração `/ship` só por invocação manual: arquiteto → trilhas paralelas com fronteiras de arquivo
  → testes → revisão independente (recebe o diff, não a conclusão) → quality gate.
- Hooks em Node (`.mjs`) para rodar igual em Windows/macOS/Linux, com testes de contrato
  (`src/test/hooks.test.ts`).

## Consequências
- (+) Contexto base pequeno; regras específicas aparecem só onde importam.
- (+) Proteções críticas não dependem do modelo obedecer (hook + `permissions.deny`).
- (+) Cada peça é testável/auditável isoladamente.
- (−) Mais arquivos para manter; mitigado por `docs/agents.md` como índice único.
