import { open, save } from "@tauri-apps/plugin-dialog";
import { Eye, FolderOpen, KeyRound, Save } from "lucide-react";
import { useState } from "react";
import { StatusPill } from "@/components/ui/status";
import { Button, Card, CardTitle, Field, inputClass } from "@/components/ui/primitives";
import { run } from "@/lib/actions";
import { call } from "@/lib/backend";
import { formatMoment } from "@/lib/format";
import type { BackupStatus, Screens } from "@/lib/types";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

type Schedule = BackupStatus["schedule"];

export function BackupSettings({ settings }: { settings: Screens["settings"] }) {
  const { schedule, lastSuccessAt, lastError } = settings.backup;
  const { pending, feedback, exec } = useAction();
  const change = (next: Partial<Schedule>) => {
    const { folder, everyDays, keep } = { ...schedule, ...next };
    exec(() => run("backup_schedule", { folder, everyDays: String(everyDays), keep: String(keep) }));
  };

  async function chooseFolder() {
    const folder = await open({ directory: true, title: "Onde guardar os backups?" });
    if (folder) change({ folder });
  }

  return (
    <Card>
      <CardTitle hint="Arquivos criptografados num pendrive, HD externo, pasta de rede ou pasta sincronizada">Backup</CardTitle>
      <div className="grid grid-cols-1 gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void chooseFolder()} disabled={pending}>
            <FolderOpen size={16} aria-hidden /> {schedule.folder ? "Trocar pasta" : "Escolher pasta"}
          </Button>
          {schedule.folder ? <span className="min-w-0 text-sm break-all text-ink-2">{schedule.folder}</span> : <span className="text-sm text-ink-2">Sem pasta, não há backup automático.</span>}
        </div>

        {schedule.folder ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Frequência">
                <select className={inputClass} value={schedule.everyDays} disabled={pending} onChange={(e) => change({ everyDays: Number(e.target.value) })}>
                  <option value={1}>Todo dia</option>
                  <option value={7}>Toda semana</option>
                  <option value={30}>Todo mês</option>
                  <option value={0}>Só quando eu pedir</option>
                </select>
              </Field>
              <Field label="Guardar">
                <select className={inputClass} value={schedule.keep} disabled={pending} onChange={(e) => change({ keep: Number(e.target.value) })}>
                  {[5, 10, 30, 90].map((n) => (
                    <option key={n} value={n}>
                      os {n} mais recentes
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" disabled={pending} onClick={() => exec(() => run("backup_now"))}>
                <Save size={16} aria-hidden /> {pending ? "Aguarde…" : "Fazer backup agora"}
              </Button>
              {lastError ? (
                <StatusPill tone="critical" label={`Falhou: ${lastError}`} />
              ) : lastSuccessAt ? (
                <StatusPill tone="good" label={`Último: ${formatMoment(lastSuccessAt)}`} />
              ) : (
                <StatusPill tone="warning" label="Nenhum backup ainda" />
              )}
            </div>
          </>
        ) : null}
        <Feedback feedback={feedback} />
        <RecoveryKey />
      </div>
    </Card>
  );
}

function RecoveryKey() {
  const [key, setKey] = useState<string | null>(null);
  const { pending, feedback, exec } = useAction();

  async function saveKit() {
    const path = await save({ title: "Salvar kit de recuperação", defaultPath: "financas-kit-de-recuperacao.txt", filters: [{ name: "Texto", extensions: ["txt"] }] });
    if (path) exec(() => run("recovery_kit_save", { path }));
  }

  return (
    <div className="rounded-xl bg-surface-2 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <KeyRound size={16} aria-hidden /> Chave de recuperação
      </h3>
      <p className="mt-1 text-sm text-ink-2">
        É a única forma de abrir seus backups em outro computador. Imprima ou guarde num gerenciador de senhas, nunca na mesma pasta dos backups. Ninguém consegue recuperá-la por você.
      </p>
      {key ? <code className="mt-3 block rounded-lg border border-line bg-surface p-3 text-sm break-words select-all">{key}</code> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button onClick={() => (key ? setKey(null) : void call<string>("recovery_key").then(setKey))}>
          <Eye size={16} aria-hidden /> {key ? "Esconder" : "Mostrar"}
        </Button>
        <Button disabled={pending} onClick={() => void saveKit()}>
          Salvar kit
        </Button>
        <Feedback feedback={feedback} />
      </div>
    </div>
  );
}
