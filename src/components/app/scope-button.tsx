"use client";

import { useTransition, type ReactNode } from "react";
import { setScopeAction } from "@/app/actions";
import { cn } from "@/lib/cn";

/** Switches the global view scope (same as picking it in the sidebar switcher). */
export function ScopeButton({ scopeKey, children, className, title }: { scopeKey: string; children: ReactNode; className?: string; title?: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      title={title}
      disabled={pending}
      onClick={() =>
        start(async () => {
          await setScopeAction(scopeKey);
          window.scrollTo({ top: 0 });
        })
      }
      className={cn("text-left transition disabled:opacity-60", className)}
    >
      {children}
    </button>
  );
}
