"use client";

import { RefreshCw } from "lucide-react";
import { syncConnectionAction, syncNowAction } from "@/app/actions";
import { Button } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

/** Syncs every connection, or just one institution when `connectionId` is given. */
export function SyncButton({ connectionId, label = "Sincronizar" }: { connectionId?: string; label?: string }) {
  const { pending, feedback, exec } = useAction();
  return (
    <div className="flex items-center gap-3">
      <Feedback feedback={feedback} />
      <Button onClick={() => exec(() => (connectionId ? syncConnectionAction(connectionId) : syncNowAction()))} disabled={pending}>
        <RefreshCw size={16} className={cn(pending && "animate-spin")} aria-hidden />
        {pending ? "Sincronizando…" : label}
      </Button>
    </div>
  );
}
