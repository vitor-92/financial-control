import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/lib/actions";
import { refresh } from "@/lib/backend";

export type FeedbackState = { ok: boolean; text: string } | null;

/** Runs an action with a pending state and a short message, then reloads what is on screen. */
export function useAction() {
  const [pending, start] = useTransition();
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  function exec(action: () => Promise<ActionResult>, onSuccess?: () => void) {
    start(async () => {
      const result = await action();
      if (result.ok) {
        setFeedback(result.message ? { ok: true, text: result.message } : null);
        onSuccess?.();
        refresh();
      } else {
        setFeedback({ ok: false, text: result.error });
      }
    });
  }

  /** For `onSubmit`: what was typed is only cleared when it worked. */
  const submit = (action: (fields: FormData) => Promise<ActionResult>, onSuccess?: () => void) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    exec(
      () => action(new FormData(form)),
      () => {
        form.reset();
        onSuccess?.();
      },
    );
  };

  return { pending, feedback, exec, submit };
}
