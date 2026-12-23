import { ChevronLeft, ChevronRight } from "lucide-react";
import { useShell } from "@/lib/backend";
import { addMonths, formatMonth, type Month } from "@/lib/format";
import { Link, useLocation } from "@/lib/router";

/** The month in the address (`?m=YYYY-MM`), or the current one. */
export function useMonth(): Month {
  const { today } = useShell();
  const month = useLocation().param("m");
  return month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : today.slice(0, 7);
}

export function MonthPicker({ month, basePath }: { month: Month; basePath: string }) {
  const { today } = useShell();
  const next = addMonths(month, 1);
  return (
    <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
      <Link href={`${basePath}?m=${addMonths(month, -1)}`} className="rounded-md p-1.5 text-ink-2 hover:bg-surface-2" aria-label="Mês anterior">
        <ChevronLeft size={16} />
      </Link>
      <span className="min-w-36 text-center text-sm font-medium">{formatMonth(month)}</span>
      {next <= today.slice(0, 7) ? (
        <Link href={`${basePath}?m=${next}`} className="rounded-md p-1.5 text-ink-2 hover:bg-surface-2" aria-label="Próximo mês">
          <ChevronRight size={16} />
        </Link>
      ) : (
        <span className="p-1.5 text-ink-3 opacity-40" aria-hidden>
          <ChevronRight size={16} />
        </span>
      )}
    </div>
  );
}
