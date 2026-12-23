"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Card, Field, inputClass } from "@/components/ui/primitives";
import { Feedback } from "./feedback";

type AccountOption = { id: string; name: string; manual: boolean };

export function StatementTransfer({ accounts }: { accounts: AccountOption[] }) {
  const [selected, setSelected] = useState(accounts.find((account) => account.manual)?.id ?? accounts[0]?.id ?? "");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const account = accounts.find((account) => account.id === selected);
  const router = useRouter();
  const url = "/api/extratos?conta=" + encodeURIComponent(selected);

  async function importFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("statement");
    if (!(file instanceof File) || !file.size || !account?.manual) return;
    const format = file.name.toLowerCase().split(".").at(-1);
    if (format !== "csv" && format !== "ofx") {
      setFeedback({ ok: false, text: "Escolha um arquivo CSV ou OFX." });
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      const response = await fetch(url + "&formato=" + format, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Falha ao importar o arquivo.");
      setFeedback({ ok: true, text: `${result.inserted} importados, ${result.skipped} já existentes.` });
      form.reset();
      router.refresh();
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : "Falha ao importar o arquivo." });
    } finally {
      setPending(false);
    }
  }

  if (!accounts.length) return null;
  return (
    <Card className="mb-4">
      <details>
        <summary className="cursor-pointer font-medium">Importar ou exportar extrato</summary>
        <div className="mt-3 grid gap-3">
          <Field label="Conta do extrato">
            <select className={inputClass} value={selected} onChange={(event) => setSelected(event.target.value)} disabled={pending}>
              {accounts.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select>
          </Field>
          <a href={url} download className="w-fit text-sm font-medium text-brand hover:underline">Baixar lançamentos CSV</a>
          {account?.manual ? (
            <form className="grid gap-3" onSubmit={importFile}>
              <Field label="Arquivo CSV ou OFX">
                <input type="file" name="statement" accept=".ofx,.csv" className={inputClass} required disabled={pending} />
              </Field>
              <p className="text-sm text-ink-2">Extrato do banco em CSV (colunas de data, descrição e valor) ou OFX de uma conta. Suas regras de categorização são aplicadas.</p>
              <Button type="submit" disabled={pending} className="w-fit">{pending ? "Importando…" : "Importar lançamentos"}</Button>
            </form>
          ) : <p className="text-sm text-ink-2">Selecione uma conta manual para importar.</p>}
          <Feedback feedback={feedback} />
        </div>
      </details>
    </Card>
  );
}
