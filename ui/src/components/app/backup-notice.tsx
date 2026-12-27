import { ShieldAlert } from "lucide-react";
import { formatMoment } from "@/lib/format";
import { Link } from "@/lib/router";
import type { BackupStatus } from "@/lib/types";

/** The data exists only on this computer, so a missing or failing backup is worth a line. */
export function BackupNotice({ backup }: { backup: BackupStatus }) {
  if (backup.schedule.folder && !backup.lastError) return null;
  return (
    <Link href="/configuracoes" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-5 py-3 text-sm hover:bg-surface-2">
      <span className="flex items-center gap-2">
        <ShieldAlert size={16} className={backup.lastError ? "text-critical-ink" : "text-ink-2"} aria-hidden />
        {backup.lastError
          ? `O último backup falhou: ${backup.lastError}${backup.lastSuccessAt ? ` O mais recente é de ${formatMoment(backup.lastSuccessAt)}.` : ""}`
          : "Seus dados existem só neste computador e ainda não têm backup."}
      </span>
      <span className="font-medium text-brand">{backup.lastError ? "Ver backup →" : "Configurar backup →"}</span>
    </Link>
  );
}
