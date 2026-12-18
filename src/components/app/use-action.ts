"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/app/actions";

/** Runs a server action with pending state and a transient feedback message. */
export function useAction() {
  const [pending, start] = useTransition();
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const router = useRouter();

  function exec(fn: () => Promise<ActionResult>, opts: { onSuccess?: () => void } = {}) {
    start(async () => {
      const r = await fn();
      if (r.ok) {
        setFeedback(r.message ? { ok: true, text: r.message } : null);
        opts.onSuccess?.();
        router.refresh();
      } else {
        setFeedback({ ok: false, text: r.error });
      }
    });
  }
  return { pending, feedback, exec, clear: () => setFeedback(null) };
}
