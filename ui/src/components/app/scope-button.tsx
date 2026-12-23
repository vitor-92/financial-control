import type { ReactNode } from "react";
import { setScope } from "@/lib/backend";
import { cn } from "@/lib/cn";

/** Switches the accounts shown in the whole app (same as picking them in the sidebar). */
export function ScopeButton({ scopeKey, children, className, title }: { scopeKey: string; children: ReactNode; className?: string; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={() => {
        setScope(scopeKey);
        window.scrollTo({ top: 0 });
      }}
      className={cn("text-left transition", className)}
    >
      {children}
    </button>
  );
}
