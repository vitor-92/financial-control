import { open } from "@tauri-apps/plugin-dialog";
import { DatabaseBackup, FolderSearch } from "lucide-react";
import { useState } from "react";
import { ask } from "@/components/ui/ask";
import { Button, Card, CardTitle, Field, inputClass } from "@/components/ui/primitives";
import { run } from "@/lib/actions";
import { call, errorText } from "@/lib/backend";
import { formatDate, plural } from "@/lib/format";
import type { BackupFile, BackupSummary, Screens } from "@/lib/types";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

type Source = { kind: "backup" | "web_database"; path: string };

const COMMANDS = {
  backup: { inspect: "backup_inspect", restore: "backup_restore" },
  web_database: { inspect: "web_database_inspect", restore: "web_database_import" },
};

/** Pick a file, see what it holds, and only then replace what is here. */
export function RestoreSettings({ settings }: { settings: Pick<Screens["settings"], "backups" | "localBackups" | "hasData"> }) {
  const [source, setSource] = useState<Source | null>(null);
  const [key, setKey] = useState("");
  const [found, setFound] = useState<BackupSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { pending, feedback, exec } = useAction();

  async function inspect(next: Source, withKey = "") {
    setSource(next);
    setFound(null);
    setError(null);
    await call<BackupSummary>(COMMANDS[next.kind].inspect, { path: next.path, key: withKey }).then(setFound, (e) => setError(errorText(e)));
  }

  async function choose(kind: Source["kind"]) {
    const filters = kind === "backup" ? [{ name: "Backup do Finanças", extensions: ["orcabackup"] }] : [{ name: "Banco da versão web", extensions: ["db"] }];
    const path = await open({ title: "Escolha o arquivo", filters });
    setKey("");
    if (path) await inspect({ kind, path });
  }

  async function restore() {
    if (!source) return;
    if (settings.hasData && !(await ask("Substituir tudo o que está neste app pelos dados do arquivo? Uma cópia do estado atual é guardada antes.", "Substituir"))) return;
    exec(
      () => run(COMMANDS[source.kind].restore, { path: source.path, key, replace: settings.hasData }),
      () => {
        setSource(null);
        setFound(null);
        setKey("");
      },
    );
  }

  return (
    <Card>
      <CardTitle hint="Nada muda antes de você conferir o conteúdo e confirmar">Restaurar ou importar</CardTitle>
      <div className="grid grid-cols-1 gap-4">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void choose("backup")} disabled={pending}>
            <FolderSearch size={16} aria-hidden /> Abrir backup
          </Button>
          <Button onClick={() => void choose("web_database")} disabled={pending}>
            <DatabaseBackup size={16} aria-hidden /> Importar da versão web
          </Button>
        </div>

        {source ? (
          <div className="rounded-xl bg-surface-2 p-4 text-sm">
            <p className="break-all text-ink-2">{source.path}</p>
            {error ? (
              <p role="alert" className="mt-2 text-critical-ink">
                {error}
              </p>
            ) : null}
            {source.kind === "backup" && !found ? (
              <form
                className="mt-3 flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void inspect(source, key);
                }}
              >
                <Field label="Chave de recuperação" hint="Só é pedida para backups de outro computador">
                  <input className={inputClass} value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
                </Field>
                <Button type="submit">Abrir</Button>
              </form>
            ) : null}
            {found ? (
              <>
                <p className="mt-2">
                  {plural(found.counts.transactions ?? 0, "lançamento", "lançamentos")} em {plural(found.counts.accounts ?? 0, "conta", "contas")}, {plural(found.counts.budgets ?? 0, "orçamento", "orçamentos")}, {plural(found.counts.goals ?? 0, "meta", "metas")} e{" "}
                  {plural(found.counts.rules ?? 0, "regra", "regras")}
                  {found.lastTransaction ? `. O mais recente é de ${formatDate(found.lastTransaction)}.` : "."}
                </p>
                <Button variant="primary" className="mt-3" disabled={pending} onClick={restore}>
                  {pending ? "Restaurando…" : "Usar estes dados"}
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
        <Feedback feedback={feedback} />

        <FileList title="Na pasta de backup" files={settings.backups} onChoose={(path) => void inspect({ kind: "backup", path })} />
        <FileList title="Cópias de segurança automáticas neste computador" files={settings.localBackups} onChoose={(path) => void inspect({ kind: "backup", path })} />
      </div>
    </Card>
  );
}

function FileList({ title, files, onChoose }: { title: string; files: BackupFile[]; onChoose: (path: string) => void }) {
  if (files.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">
        {title} ({files.length})
      </summary>
      <ul className="mt-2 divide-y divide-line text-sm">
        {files.map((file) => (
          <li key={file.path} className="flex items-center justify-between gap-2 py-1.5">
            <span className="truncate">{file.name}</span>
            <Button variant="ghost" onClick={() => onChoose(file.path)}>
              Ver
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
