import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ScopeSwitcher } from "@/components/layout/scope-switcher";
import { Sidebar } from "@/components/layout/sidebar";
import { db } from "@/db/client";
import { scopeTree } from "@/server/scope";
import { countNeedsReview } from "@/server/transactions";
import { currentScope } from "./current-scope";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Orca Finanças", template: "%s · Orca Finanças" },
  description: "Gestão de gastos local com Open Finance (Pluggy), orçamentos e metas.",
};

// Every page reads the local SQLite database: always render fresh.
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const scope = await currentScope();
  const reviewCount = countNeedsReview(db(), scope);
  return (
    <html lang="pt-BR">
      <body className="min-h-dvh font-sans">
        <div className="mx-auto flex max-w-[1400px] flex-col md:flex-row">
          <aside className="border-line px-4 pt-4 md:sticky md:top-0 md:h-dvh md:w-60 md:shrink-0 md:border-r md:py-6">
            <div className="mb-4 flex items-center gap-2 px-3 md:mb-6">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-sm font-bold text-white" aria-hidden>
                O
              </span>
              <span className="font-semibold tracking-tight">Orca Finanças</span>
            </div>
            <div className="mb-4 md:mb-5">
              <ScopeSwitcher tree={scopeTree(db())} current={scope} />
            </div>
            <Sidebar reviewCount={reviewCount} />
            <p className="mt-6 hidden px-3 text-xs text-ink-3 md:block">Seus dados ficam só nesta máquina.</p>
          </aside>
          <main className="min-w-0 flex-1 px-4 py-6 md:px-8">{children}</main>
        </div>
      </body>
    </html>
  );
}
