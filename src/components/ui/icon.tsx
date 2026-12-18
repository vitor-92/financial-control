import {
  ArrowDownLeft, ArrowLeftRight, Briefcase, Car, Circle, CircleHelp, CreditCard, Dumbbell, Gift,
  GraduationCap, HeartPulse, House, Landmark, Laptop, PartyPopper, PawPrint, Percent, PiggyBank,
  Plane, Plug, Receipt, Repeat, Send, Shield, ShoppingBag, ShoppingBasket, Sparkles, Target,
  TrendingUp, Utensils, type LucideIcon,
} from "lucide-react";

/** Explicit registry (keeps the bundle small; category/goal icons are stored by name). */
const ICONS: Record<string, LucideIcon> = {
  "arrow-down-left": ArrowDownLeft,
  "arrow-left-right": ArrowLeftRight,
  briefcase: Briefcase,
  car: Car,
  circle: Circle,
  "circle-help": CircleHelp,
  "credit-card": CreditCard,
  dumbbell: Dumbbell,
  gift: Gift,
  "graduation-cap": GraduationCap,
  "heart-pulse": HeartPulse,
  house: House,
  landmark: Landmark,
  laptop: Laptop,
  "party-popper": PartyPopper,
  "paw-print": PawPrint,
  percent: Percent,
  "piggy-bank": PiggyBank,
  plane: Plane,
  plug: Plug,
  receipt: Receipt,
  repeat: Repeat,
  send: Send,
  shield: Shield,
  "shopping-bag": ShoppingBag,
  "shopping-basket": ShoppingBasket,
  sparkles: Sparkles,
  target: Target,
  "trending-up": TrendingUp,
  utensils: Utensils,
};

export const ICON_NAMES = Object.keys(ICONS);

export function Icon({ name, className, size = 16 }: { name: string; className?: string; size?: number }) {
  const Cmp = ICONS[name] ?? Circle;
  return <Cmp className={className} size={size} aria-hidden />;
}

/** Colored chip for a category/goal: color marks identity, the text label carries the meaning. */
export function IconChip({ name, color, size = 32 }: { name: string; color: string; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-lg"
      style={{ width: size, height: size, backgroundColor: `${color}1f`, color }}
    >
      <Icon name={name} size={Math.round(size * 0.5)} />
    </span>
  );
}
