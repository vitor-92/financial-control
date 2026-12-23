---
name: ship
description: Orquestra um time de subagentes para entregar uma feature ponta a ponta - plano (architect), implementação paralela por camada (domain/integration/frontend), testes (test-engineer), revisão dupla (code-reviewer + security-auditor) e gate de qualidade. Invocação manual - /ship <descrição da feature>.
argument-hint: "<descrição da feature>"
disable-model-invocation: true
---
# /ship — pipeline multiagente

Feature pedida: **$ARGUMENTS**

Você é o **orquestrador**. Não implemente diretamente o que um subagente pode fazer; seu papel é
dividir, paralelizar, integrar e decidir. Mantenha um TODO visível das fases.

## Fase 1 — Plano (sequencial)
Delegue ao `architect` com a descrição completa e o contexto que o usuário deu. Exija o formato de saída
dele (Contratos + tabela de Plano com coluna "Paralelo?"). Se houver perguntas em aberto que mudam o
escopo, pare e pergunte ao usuário **antes** de seguir.

## Fase 2 — Implementação (paralela onde o plano permitir)
Lance, **na mesma mensagem**, um subagente por trilha independente:
- `domain-engineer` → `crates/core` + testes (sempre primeiro se outras trilhas dependem dos contratos)
- `integration-engineer` → Pluggy, sync e gateway
- `frontend-engineer` → páginas/componentes
Cada prompt de delegação deve conter: o trecho do plano daquela trilha, os contratos acordados (Rust e JSON do `api.rs`), os
arquivos que ela PODE tocar e os que NÃO pode (evita conflito entre trilhas), e o critério de pronto.
Trilhas com dependência (ex.: UI precisa do serviço) rodam depois, com os contratos já implementados.

## Fase 3 — Integração (você)
Junte as peças que atravessam trilhas (`api.rs`, tool MCP, `ROUTES`). Rode `npm run check`. Corrija
erros de integração você mesmo; erros de lógica voltam para o dono da trilha.

## Fase 4 — Testes
`test-engineer`: "encontre o caso que quebra" nos módulos tocados. Bugs reais voltam para o dono.

## Fase 5 — Revisão (paralela)
Na mesma mensagem: `code-reviewer` (diff completo) e, se a feature toca IO/rede/segredos/Docker/MCP,
`security-auditor`. Entregue os diffs, não suas conclusões — você quer uma leitura independente.
Achados **bloqueantes** → corrigir e repetir Fase 5 apenas para o trecho corrigido.

## Fase 6 — Gate e entrega
Skill `quality-gate` com `--window`. Depois, resumo ao usuário: o que foi entregue, decisões (link de ADR), como testar
manualmente (tela + passos), e o que ficou de fora. Não faça commit sem o usuário pedir.

## Orçamento
Se a feature couber em ≤ 3 arquivos de uma camada, pule o pipeline: faça direto com um único agente
especialista + `code-reviewer`. Multiagente custa tokens; use quando paralelismo ou revisão
independente realmente pagam.
