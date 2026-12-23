import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { Link, useLocation } from "@/lib/router";

export interface NavItem {
  path: string;
  label: string;
  Icon: LucideIcon;
}

export function Sidebar({ items, reviewCount }: { items: NavItem[]; reviewCount: number }) {
  const { path: current } = useLocation();
  return (
    <nav aria-label="Principal" className="flex gap-1 relative overflow-x-auto md:flex-col md:overflow-visible">
      {items.map(({ path, label, Icon }) => {
        const active = path === current;
        return (
          <Link
            key={path}
            href={path}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition",
              active ? "bg-surface-2 text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
            )}
          >
            <Icon size={18} aria-hidden />
            <span>{label}</span>
            {path === "/transacoes" && reviewCount > 0 ? (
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
