import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { addMonths, formatMonth, monthOf, today, type ISOMonth } from "@/core/dates";

/** Server-rendered month navigation via `?m=YYYY-MM` (shareable, back-button friendly). */
export function MonthPicker({ month, basePath }: { month: ISOMonth; basePath: string }) {
  const current = monthOf(today());
  const next = addMonths(month, 1);
  return (
    <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
      <Link href={`${basePath}?m=${addMonths(month, -1)}`} className="rounded-md p-1.5 text-ink-2 hover:bg-surface-2" aria-label="Mês anterior">
        <ChevronLeft size={16} />
      </Link>
      <span className="min-w-36 text-center text-sm font-medium">{formatMonth(month)}</span>
      {next <= current ? (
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

export function resolveMonth(param: string | string[] | undefined): ISOMonth {
  const value = Array.isArray(param) ? param[0] : param;
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : monthOf(today());
}
