import { formatBRL } from "@/core/money";
import { cn } from "@/lib/cn";

/**
 * Renders cents as BRL. Inflows get the success ink plus an explicit "+" sign,
 * so direction never depends on color alone.
 */
export function Money({ cents, className, signed = false, compact = false, colored = false }: { cents: number; className?: string; signed?: boolean; compact?: boolean; colored?: boolean }) {
  return (
    <span className={cn("tabular whitespace-nowrap", colored && cents > 0 && "text-good-ink", className)}>
      {formatBRL(cents, { signed, compact })}
    </span>
  );
}
