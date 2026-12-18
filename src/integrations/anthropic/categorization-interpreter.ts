import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import { MATCH_TYPES, type ModelCommand } from "@/core/categorization-command";
import { CATEGORY_GROUPS } from "@/db/schema";
import { env } from "@/lib/env";

/** What the model is allowed to know: the category catalog. Never transactions, accounts or balances. */
export interface CatalogEntry {
  id: string;
  name: string;
  group: string;
  kind: string;
}

export interface CommandInterpreter {
  interpret(instruction: string, catalog: readonly CatalogEntry[]): Promise<ModelCommand>;
}

const ModelCommandSchema = z.object({
  understood: z.boolean(),
  reason: z.string().nullable(),
  summary: z.string(),
  text: z.string().nullable(),
  matchType: z.enum(MATCH_TYPES),
  direction: z.enum(["any", "in", "out"]),
  minAmount: z.number().nullable(),
  maxAmount: z.number().nullable(),
  currentCategoryId: z.string().nullable(),
  targetCategoryId: z.string().nullable(),
  newCategoryName: z.string().nullable(),
  newCategoryGroup: z.enum(CATEGORY_GROUPS).nullable(),
  applyToFuture: z.boolean(),
});

const SYSTEM = `You turn a Brazilian user's instruction (pt-BR) about recategorizing bank transactions into a structured filter + target.
You never see transactions; local code applies your output after the user confirms a preview.

Fields:
- text: a distinctive substring of the transaction description ONLY if the user names one (payee, merchant, keyword like "financiamento", "Pagamento de fatura"). Never invent one. matchType "contains" unless the user asks for an exact or "começa com" match.
- direction: "out" for contas, pagamentos, gastos, saídas, débitos, Pix enviado; "in" for recebimentos, entradas, salário, Pix recebido; otherwise "any".
- minAmount/maxAmount: positive numbers in reais. An exact value ("de 2600 reais", "R$ 2.600") → min = max = that value. "acima de X" → min only. "até X" → max only. "cerca de/uns X" → ±3%.
- currentCategoryId: set only when the user restricts by the category the transactions are in now ("os Pix a terceiros de 100 reais…"). Use an id from the catalog.
- targetCategoryId: the catalog id whose meaning best matches the destination (e.g. financiamento/empréstimo → the debts category). If nothing in the catalog fits, set it null and fill newCategoryName (short pt-BR title case) and newCategoryGroup (essencial = needs, estilo = wants, financeiro = savings/debts, renda = income, transferencia = moves between own accounts or card bill payments).
- applyToFuture: true unless the user says it is only for past/these transactions.
- summary: one short pt-BR sentence of what will happen, e.g. "Saídas de R$ 2.600,00 → Empréstimos e financiamentos".
- If the instruction is not about categorizing transactions, or is too vague to filter safely, set understood=false and explain in reason (pt-BR, one sentence) what is missing. Fill the other fields with null/"any"/"contains"/false.`;

/** Claude-backed interpreter. Stateless; one small request per instruction. */
export function claudeInterpreter(): CommandInterpreter {
  const { ANTHROPIC_API_KEY, ANTHROPIC_MODEL } = env();
  if (!ANTHROPIC_API_KEY) throw new Error("Assistente desativado: defina ANTHROPIC_API_KEY no .env e reinicie o app.");
  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

  return {
    async interpret(instruction, catalog) {
      const catalogText = catalog.map((c) => `${c.id} | ${c.name} | group=${c.group} | kind=${c.kind}`).join("\n");
      let response;
      try {
        response = await client.beta.messages.parse({
          model: ANTHROPIC_MODEL,
          max_tokens: 4096,
          // Policy declines are rerouted server-side instead of surfacing as an empty answer.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: SYSTEM,
          messages: [{ role: "user", content: `<categories>\n${catalogText}\n</categories>\n\n<instruction>\n${instruction}\n</instruction>` }],
          output_config: { effort: "low", format: betaZodOutputFormat(ModelCommandSchema) },
        });
      } catch (err) {
        if (err instanceof Anthropic.APIError) {
          throw new Error(err.status === 401 ? "Chave ANTHROPIC_API_KEY inválida." : `Falha ao falar com o Claude (HTTP ${err.status ?? "?"}).`);
        }
        throw new Error("Não foi possível contatar o Claude. Verifique a conexão.");
      }
      if (response.stop_reason === "refusal") throw new Error("O Claude recusou esse pedido. Tente reformular.");
      if (!response.parsed_output) throw new Error("O Claude não devolveu uma resposta válida. Tente de novo.");
      return response.parsed_output;
    },
  };
}
