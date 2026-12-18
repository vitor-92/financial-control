import type { Metadata } from "next";
import { DeleteButton, ReapplyRulesButton, RuleForm, RuleToggle } from "@/components/app/forms";
import { Money } from "@/components/ui/money";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { db } from "@/db/client";
import { categoryIndex } from "@/server/insights";
import { listRules } from "@/server/rules";

export const metadata: Metadata = { title: "Regras" };

const MATCH = { contains: "contém", equals: "igual a", starts_with: "começa com", regex: "regex" } as const;

export default function RulesPage() {
  const rules = listRules(db());
  const categories = [...categoryIndex(db()).values()];
  return (
    <>
      <PageHeader
        title="Regras"
        subtitle="Categorize, renomeie ou oculte transações automaticamente. Regras vencem a categoria da Pluggy; escolhas manuais vencem as regras."
        actions={<ReapplyRulesButton />}
      />
      <div className="grid gap-4">
        {rules.length === 0 ? (
          <EmptyState title="Nenhuma regra">Dica: na lista de transações, o ícone de varinha cria uma regra a partir de qualquer lançamento.</EmptyState>
        ) : (
          <Card className="p-0">
            <ul className="divide-y divide-line">
              {rules.map(({ rule, categoryName }) => (
                <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                  <div>
                    <p className="font-medium">{rule.name}</p>
                    <p className="text-xs text-ink-2">
                      Descrição {MATCH[rule.matchType]} “{rule.pattern}”
                      {rule.direction !== "any" ? ` · só ${rule.direction === "in" ? "entradas" : "saídas"}` : ""}
                      {rule.minAmountCents != null ? <> · ≥ <Money cents={rule.minAmountCents} /></> : null}
                      {rule.maxAmountCents != null ? <> · ≤ <Money cents={rule.maxAmountCents} /></> : null}
                      {" → "}
                      {categoryName ? <Badge>{categoryName}</Badge> : null} {rule.setDescription ? <Badge>renomear: {rule.setDescription}</Badge> : null}{" "}
                      {rule.setExcluded ? <Badge>ocultar</Badge> : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-ink-3">aplicada {rule.timesApplied}×</span>
                    <RuleToggle id={rule.id} enabled={rule.enabled} />
                    <DeleteButton kind="rule" id={rule.id} label="Excluir regra" />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card>
          <CardTitle>Nova regra</CardTitle>
          <RuleForm categories={categories} />
        </Card>
      </div>
    </>
  );
}
