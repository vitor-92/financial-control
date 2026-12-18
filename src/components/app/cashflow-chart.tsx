"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMonthShort } from "@/core/dates";
import { formatBRL } from "@/core/money";

interface Point {
  month: string;
  incomeCents: number;
  expenseCents: number;
}

/**
 * Income vs. expenses per month: two categorical series (validated slots 1 & 2),
 * one shared axis, thin bars with rounded data-ends, a 2px gap between bars,
 * legend + hover tooltip; the table on the Relatórios page is the accessible view.
 */
export function CashflowChart({ data }: { data: Point[] }) {
  const rows = data.map((d) => ({ label: formatMonthShort(d.month), Receitas: d.incomeCents / 100, Despesas: d.expenseCents / 100 }));
  return (
    <div className="h-64 w-full">
      <div className="mb-2 flex gap-4 text-xs text-ink-2" aria-hidden>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-series-1" /> Receitas
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-series-2" /> Despesas
        </span>
      </div>
      <ResponsiveContainer width="100%" height="90%">
        <BarChart data={rows} barGap={2} barCategoryGap="28%" margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "var(--axis)" }} tick={{ fill: "var(--ink-2)", fontSize: 12 }} />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={64}
            tick={{ fill: "var(--ink-2)", fontSize: 12 }}
            tickFormatter={(v: number) => formatBRL(Math.round(v * 100), { compact: true })}
          />
          <Tooltip
            cursor={{ fill: "var(--surface-2)" }}
            contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 12, color: "var(--ink)", fontSize: 13 }}
            formatter={(v) => formatBRL(Math.round(Number(v) * 100))}
          />
          <Bar dataKey="Receitas" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="Despesas" fill="var(--series-2)" radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
