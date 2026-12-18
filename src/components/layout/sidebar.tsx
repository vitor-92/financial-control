"use client";

import { ArrowLeftRight, Building2, CalendarClock, ChartColumn, Calculator, LayoutDashboard, PiggyBank, Tags, Target, Wand2 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const NAV = [
  { href: "/", label: "Visão geral", Icon: LayoutDashboard },
  { href: "/transacoes", label: "Transações", Icon: ArrowLeftRight, badge: "review" as const },
  { href: "/orcamentos", label: "Orçamentos", Icon: PiggyBank },
  { href: "/metas", label: "Metas", Icon: Target },
  { href: "/planejamento", label: "Planejamento", Icon: Calculator },
  { href: "/recorrentes", label: "Recorrentes", Icon: CalendarClock },
  { href: "/relatorios", label: "Relatórios", Icon: ChartColumn },
  { href: "/contas", label: "Contas", Icon: Building2 },
  { href: "/categorias", label: "Categorias", Icon: Tags },
  { href: "/regras", label: "Regras", Icon: Wand2 },
];

export function Sidebar({ reviewCount }: { reviewCount: number }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Principal" className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
      {NAV.map(({ href, label, Icon, badge }) => {
        const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition",
              active ? "bg-surface-2 text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
            )}
          >
            <Icon size={18} aria-hidden />
            <span>{label}</span>
            {badge === "review" && reviewCount > 0 ? (
              <span className="ml-auto rounded-full bg-brand px-1.5 text-xs font-semibold text-white" aria-label={`${reviewCount} para revisar`}>
                {reviewCount > 99 ? "99+" : reviewCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
