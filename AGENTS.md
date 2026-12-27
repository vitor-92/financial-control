# Finanças — para qualquer agente de código

As instruções do projeto têm **uma fonte só**: [CLAUDE.md](CLAUDE.md). Leia-o antes de mudar algo.

- Regras por área: `.claude/rules/*.md` (o campo `paths` diz a quais arquivos cada uma se aplica).
- Procedimentos: `.claude/skills/<nome>/SKILL.md`. Escolha pela `description`.
- Papéis especializados: `.claude/agents/*.md`.

Se a sua ferramenta não executa os hooks de `.claude/hooks/`, cumpra você mesmo o que eles garantem: não leia
`.env`, bancos (`*.db`), chaves (`*.dpapi`) nem backups (`*.orcabackup`); não envie nada ao remoto sem pedido.
