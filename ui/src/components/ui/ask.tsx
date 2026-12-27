import { useEffect, useRef, useState } from "react";
import { Button } from "./primitives";

type Question = { text: string; action: string; answer: (yes: boolean) => void };
let show: ((question: Question) => void) | null = null;

/**
 * Asks before something that is hard to undo. Never use `window.confirm`: Tauri's dialog plugin
 * replaces it with an async function, so `if (confirm(…))` is always true.
 */
export const ask = (text: string, action: string) => new Promise<boolean>((answer) => (show ? show({ text, action, answer }) : answer(false)));

/** Mounted once, at the root. Escape and closing count as "no". */
export function AskHost() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  useEffect(() => {
    show = setQuestion;
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (question) dialog.current?.showModal();
  }, [question]);
  if (!question) return null;
  const reply = (yes: boolean) => {
    question.answer(yes);
    setQuestion(null);
  };
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-labelledby="ask-text"
      onCancel={(event) => {
        event.preventDefault();
        reply(false);
      }}
      className="m-auto w-full max-w-md rounded-2xl border border-line bg-surface p-5 text-ink shadow-xl backdrop:bg-black/40"
    >
      <p id="ask-text">{question.text}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button autoFocus onClick={() => reply(false)}>
          Cancelar
        </Button>
        <Button variant="danger" onClick={() => reply(true)}>
          {question.action}
        </Button>
      </div>
    </dialog>
  );
}
