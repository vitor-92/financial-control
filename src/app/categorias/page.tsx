import type { Metadata } from "next";
import { CategoryRowEditor, NewCategoryForm, type GroupOption } from "@/components/app/category-manager";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { GROUP_LABELS, kindForGroup } from "@/core/categories";
import { db } from "@/db/client";
import { CATEGORY_GROUPS } from "@/db/schema";
import { listCategoriesWithUsage } from "@/server/categories";

export const metadata: Metadata = { title: "Categorias" };

const GROUP_HINTS: Record<string, string> = {
  renda: "Entradas de dinheiro",
  essencial: "Necessidades — meta de 50% da renda",
  estilo: "Desejos — meta de 30% da renda",
  financeiro: "Poupança, investimentos e dívidas — meta de 20%",
  transferencia: "Entre contas próprias e fatura do cartão: não contam como gasto nem receita",
};

export default function CategoriesPage() {
  const rows = listCategoriesWithUsage(db());
  const groups: GroupOption[] = CATEGORY_GROUPS.map((g) => ({ value: g, label: GROUP_LABELS[g], kind: kindForGroup(g) }));

  return (
    <>
      <PageHeader title="Categorias" subtitle="Renomeie, mude o grupo (50/30/20) ou crie categorias suas." />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="flex flex-col gap-4 xl:col-span-2">
          {CATEGORY_GROUPS.map((g) => {
            const inGroup = rows.filter((r) => r.group === g);
            if (inGroup.length === 0) return null;
            return (
              <Card key={g} className="p-0">
                <div className="px-4 pt-4">
                  <CardTitle hint={GROUP_HINTS[g]}>{GROUP_LABELS[g]}</CardTitle>
                </div>
                <ul className="divide-y divide-line border-t border-line">
                  {inGroup.map((r) => (
                    <li key={r.id}>
                      <CategoryRowEditor row={r} groups={groups} />
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
        <div className="flex flex-col gap-4">
          <Card>
            <CardTitle>Nova categoria</CardTitle>
            <NewCategoryForm groups={groups} />
          </Card>
          <p className="text-xs text-ink-3">
            Categorias padrão podem ser renomeadas e trocar de grupo dentro do mesmo tipo (ex.: “Pix a terceiros” de Estilo de vida para Essenciais). Só as suas podem ser excluídas —
            as transações delas voltam para a caixa de revisão.
          </p>
        </div>
      </div>
    </>
  );
}
