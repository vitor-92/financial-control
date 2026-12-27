import { cn } from "@/lib/cn";

export function Feedback({ feedback }: { feedback: { ok: boolean; text: string } | null }) {
  if (!feedback) return null;
  return (
    <p role="status" className={cn("text-sm", feedback.ok ? "text-good-ink" : "text-critical-ink")}>
      {feedback.text}
    </p>
  );
}
