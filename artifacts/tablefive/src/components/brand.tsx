import type { CSSProperties, ReactNode } from "react";
import { Link } from "wouter";
import {
  Beef,
  Cake,
  Coffee,
  Cookie,
  CupSoda,
  Drumstick,
  Fish,
  Pizza,
  Salad,
  Sandwich,
  Soup,
  Store,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { assetUrl } from "@/lib/format";

const TONES = ["tangerine", "saffron", "leaf", "coral", "teal"] as const;

/** One of the five logo pin colours, stable for a given number. */
export function toneStyle(n: number): CSSProperties {
  return { "--pin": `hsl(var(--${TONES[Math.abs(n) % TONES.length]}))` } as CSSProperties;
}

export function Logo({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      className={cn("inline-flex items-center gap-2.5", className)}
      aria-label="TableFive home"
      data-testid="link-home-logo"
    >
      <img src={assetUrl("/logo-mark.png")} alt="" width={36} height={44} className="h-10 w-auto mix-blend-multiply sm:h-11" />
      <Wordmark className="text-xl sm:text-2xl" />
    </Link>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("whitespace-nowrap font-display font-bold tracking-tight", className)}>
      Table<span className="text-tangerine">Five</span>
    </span>
  );
}

const ICONS: [RegExp, LucideIcon][] = [
  [/chicken|wing|peri/, Drumstick],
  [/braai|grill|meat|burger|beef/, Beef],
  [/kota|sandwich|wrap|roll|gatsby|bunny/, Sandwich],
  [/pizza/, Pizza],
  [/salad|vegan|veg|health|bowl/, Salad],
  [/fish|sea|sushi/, Fish],
  [/coffee|tea|breakfast/, Coffee],
  [/drink|juice|beverage|smoothie/, CupSoda],
  [/bak|cake|dessert|sweet/, Cake],
  [/snack|treat/, Cookie],
  [/plate|stew|curry|soup|tradition|home|pap|meal/, Soup],
  [/grocer|store|shop|market/, Store],
];

export function categoryIcon(slug: string): LucideIcon {
  return ICONS.find(([re]) => re.test(slug))?.[1] ?? UtensilsCrossed;
}

export function Pin({ tone, className, children }: { tone: number; className?: string; children: ReactNode }) {
  return (
    <span className={cn("pin text-[hsl(45_60%_98%)]", className)} style={toneStyle(tone)} aria-hidden="true">
      {children}
    </span>
  );
}
