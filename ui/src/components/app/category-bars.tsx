import { Link } from "@/lib/router";
import { IconChip } from "@/components/ui/icon";
import { Money } from "@/components/ui/money";

interface Row {
  categoryId: string;
  name: string;
  color: string;
  icon: string;
  spentCents: number;
  share: number;
  previousCents: number;
}

/**
 * Ranked horizontal bars. Magnitude is the job, so every bar uses ONE hue
 * (series-1); category identity is carried by the labeled icon chip, not by
 * 20+ bar colors.
 */
export function CategoryBars({ rows, month, limit = 8 }: { rows: Row[]; month: string; limit?: number }) {
  const max = Math.max(1, ...rows.map((r) => r.spentCents));
  return (
    <ul className="flex flex-col gap-3">
      {rows.slice(0, limit).map((r) => {
        const delta = r.previousCents > 0 ? (r.spentCents - r.previousCents) / r.previousCents : null;
        return (
          <li key={r.categoryId}>
            <Link href={`/transacoes?m=${month}&categoria=${r.categoryId}`} className="group flex items-center gap-3">
              <IconChip name={r.icon} color={r.color} size={28} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-medium group-hover:underline">{r.name}</span>
                  <span className="flex items-baseline gap-2">
                    {delta != null && Math.abs(delta) >= 0.1 ? (
                      <span className="text-xs text-ink-2" title="vs. mês anterior">
                        {delta > 0 ? "▲" : "▼"} {Math.round(Math.abs(delta) * 100)}%
                      </span>
                    ) : null}
                    <Money cents={r.spentCents} className="font-medium" />
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-series-1" style={{ width: `${(r.spentCents / max) * 100}%` }} />
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
