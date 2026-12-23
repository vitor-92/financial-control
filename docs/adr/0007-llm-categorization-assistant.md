# ADR-0007 — Assistente de categorização em linguagem natural

**Status:** aceito · 2026-12-18 · desde o ADR-0009 a chamada usa o Claude Code instalado (login do próprio usuário) ou, como alternativa, uma chave de API; o que é enviado não mudou. Os arquivos citados abaixo são da versão web; hoje é `crates/app/src/assistant.rs`

## Contexto
Recategorizar em lote ("todas as saídas de R$ 2.600 são financiamento") exigia criar regra à mão,
campo a campo. Um LLM entende o pedido em português com facilidade — mas o app é local-first e a
regra de ouro 4 proíbe enviar dados bancários para fora da máquina.

## Decisão
1. **O modelo só interpreta; quem aplica é código local.** O Claude recebe apenas o texto digitado e
   o catálogo de categorias (id, nome, grupo, tipo) e devolve um comando estruturado (structured outputs,
   schema zod). Nenhuma transação, conta, saldo ou valor do banco é enviado.
2. **Comando → filtro determinístico** (`src/core/categorization-command.ts`): texto/valor/direção/
   categoria atual, convertido para centavos na borda e validado contra o catálogo real. Filtro vazio é
   recusado (nunca "tudo").
3. **Prévia obrigatória.** A UI mostra quantas e quais transações mudam (inclusive as que o usuário tinha
   categorizado à mão) antes de qualquer escrita. O comando volta do navegador e é revalidado no servidor.
4. **Aplicação = escolha do usuário + regra.** As transações atuais ficam com `category_source = user`
   (sync não sobrescreve); se o filtro tiver texto ou valor, cria-se uma regra com prioridade 50 para que as
   próximas sincronizações já entrem na categoria certa.
5. **Opcional.** Sem `ANTHROPIC_API_KEY` o campo aparece desativado; o resto do app não depende dele.
   Modelo configurável por `ANTHROPIC_MODEL` (padrão `claude-opus-5-5`, effort `low`, fallback de recusa no servidor).

Categorias passam a ser editáveis (nome, cor, grupo) e o usuário pode criar as suas. Categorias padrão só
trocam de grupo dentro do mesmo tipo (despesa/receita/transferência), porque a semântica do fluxo de caixa
depende do tipo; o seed de boot deixou de sobrescrever o grupo.

## Consequências
- A regra de ouro 4 ganha uma exceção explícita e estreita: texto digitado + catálogo de categorias.
  O teste `categorization-assistant.test.ts` garante que descrições de transações não chegam ao interpretador.
- Interpretador é uma interface (`CommandInterpreter`): testes usam um falso, sem rede.
- Um pedido ambíguo volta como erro explicando o que falta, em vez de um palpite aplicado.
