import { useEffect, useState } from "react";

/** Local data usually arrives at once: the text only shows when it takes a moment. */
export function Loading() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p role="status" className="py-12 text-center text-sm text-ink-2">
      {visible ? "Carregando…" : ""}
    </p>
  );
}
