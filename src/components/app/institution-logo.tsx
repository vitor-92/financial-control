import { Building2, Wallet } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Institution mark: initials or an image from an explicitly opened bank picker.
 * Decorative — always rendered next to the institution's name, so alt is empty.
 */
export function InstitutionLogo({ name, imageUrl, color, size = 28, manual = false, className, loadImage = false }: { name: string; imageUrl?: string | null; color?: string | null; size?: number; manual?: boolean; className?: string; loadImage?: boolean }) {
  const box = { width: size, height: size };
  if (loadImage && imageUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- remote logos from Pluggy's CDN, tiny and already optimized
    return <img src={imageUrl} alt="" style={box} className={cn("shrink-0 rounded-lg bg-white object-contain", className)} />;
  }
  if (manual) {
    return (
      <span style={box} className={cn("inline-flex shrink-0 items-center justify-center rounded-lg bg-surface-2 text-ink-2", className)} aria-hidden>
        <Wallet size={Math.round(size * 0.55)} />
      </span>
    );
  }
  const initials = name
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-Z0-9]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <span
      style={{ ...box, background: color ?? undefined, fontSize: Math.round(size * 0.38) }}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-lg font-semibold text-white", !color && "bg-ink-3", className)}
      aria-hidden
    >
      {initials || <Building2 size={Math.round(size * 0.55)} />}
    </span>
  );
}
