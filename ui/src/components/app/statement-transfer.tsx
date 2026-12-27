import { open, save } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { Button, Card, Field, inputClass } from "@/components/ui/primitives";
import { run } from "@/lib/actions";
import { useShell } from "@/lib/backend";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

type AccountOption = { id: string; name: string; manual: boolean };

export function StatementTransfer({ accounts }: { accounts: AccountOption[] }) {
  const { today } = useShell();
  const [chosen, setChosen] = useState("");
  const { pending, feedback, exec } = useAction();
  const account = accounts.find((a) => a.id === chosen) ?? accounts.find((a) => a.manual) ?? accounts[0];
  if (!account) return null;

  async function importFile(accountId: string) {
    const path = await open({ title: "Escolha o extrato", filters: [{ name: "Extrato (CSV ou OFX)", extensions: ["csv", "ofx"] }] });
    if (path) exec(() => run("statement_import", { accountId, path }));
  }

  async function exportFile(accountId: string) {
    const path = await save({ title: "Salvar lançamentos", defaultPath: `lancamentos-${today}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (path) exec(() => run("statement_export", { accountId, path }));
  }

  return (
    <Card className="mb-4">
      <details>
        <summary className="cursor-pointer font-medium">Importar ou exportar extrato</summary>
        <div className="mt-3 grid gap-3">
          <Field label="Conta do extrato">
            <select className={inputClass} value={account.id} onChange={(event) => setChosen(event.target.value)} disabled={pending}>
              {accounts.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <p className="text-sm text-ink-2">
            {account.manual
              ? "Aceita o CSV do seu banco (colunas de data, descrição e valor) ou o OFX de uma conta. O que já existe não é duplicado, e suas regras são aplicadas."
              : "Esta conta vem do banco sozinha. Para importar um extrato, escolha uma conta manual."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {account.manual ? (
              <Button variant="primary" disabled={pending} onClick={() => void importFile(account.id)}>
                {pending ? "Aguarde…" : "Importar extrato"}
              </Button>
            ) : null}
            <Button disabled={pending} onClick={() => void exportFile(account.id)}>
              Exportar em CSV
            </Button>
            <Feedback feedback={feedback} />
          </div>
        </div>
      </details>
    </Card>
  );
}
