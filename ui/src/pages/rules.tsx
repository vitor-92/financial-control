import { DeleteButton, ReapplyRulesButton, RuleForm, RuleToggle } from "@/components/app/forms";
import { Loading } from "@/components/ui/loading";
import { Money } from "@/components/ui/money";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { useScreen } from "@/lib/backend";

const MATCH = { contains: "contém", equals: "igual a", starts_with: "começa com", regex: "regex" } as const;

export function RulesPage() {
  const d = useScreen("rules");
  if (!d) return <Loading />;
  const { rules, categories } = d;
  return (
    <>
      <PageHeader
        title="Regras"
        subtitle="Categorize, renomeie ou oculte transações automaticamente. Regras vencem a categoria da Pluggy; escolhas manuais vencem as regras."
        actions={<ReapplyRulesButton />}
      />
      <div className="grid grid-cols-1 gap-4">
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
                      {rule.pattern ? `Descrição ${MATCH[rule.matchType]} “${rule.pattern}”` : "Qualquer descrição"}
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
