import { useEffect, useRef, useState } from "react";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
  type PanInfo,
} from "framer-motion";
import { Link, useLocation } from "wouter";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import type { Product } from "@workspace/api-client-react";
import { Photo, Price, SampleBadge } from "@/components/food";
import { Bone, btn } from "@/components/states";
import { cn } from "@/lib/utils";

const mod = (n: number, m: number) => ((n % m) + m) % m;

function Tray() {
  return (
    <div aria-hidden="true" className="absolute inset-x-0 top-[24cqw] h-[44cqw]">
      <div className="absolute inset-0 rounded-[50%] bg-ink shadow-[0_5cqw_6cqw_-3cqw_hsl(var(--ink)/0.45)]" />
      <div className="absolute inset-x-[1.4cqw] bottom-[4.2cqw] top-[0.8cqw] rounded-[50%] bg-secondary" />
      <div className="absolute inset-x-[14cqw] bottom-[10cqw] top-[6cqw] rounded-[50%] border border-ink/15" />
    </div>
  );
}

function Dish({
  product,
  index,
  count,
  turn,
  isFront,
  onPick,
}: {
  product: Product;
  index: number;
  count: number;
  turn: MotionValue<number>;
  isFront: boolean;
  onPick: () => void;
}) {
  const angle = (t: number) => ((index - t) / count) * Math.PI * 2;
  const depth = (t: number) => (Math.cos(angle(t)) + 1) / 2;
  const x = useTransform(turn, (t) => `${Math.sin(angle(t)) * 34}cqw`);
  const y = useTransform(turn, (t) => `${Math.cos(angle(t)) * 13.5}cqw`);
  const scale = useTransform(turn, (t) => 0.44 + 0.56 * depth(t) ** 1.4);
  const zIndex = useTransform(turn, (t) => Math.round(depth(t) * 20) + 1);

  return (
    <motion.button
      type="button"
      onClick={onPick}
      style={{ x, y, scale, zIndex }}
      className="absolute left-[29cqw] top-[15cqw] size-[42cqw] rounded-full bg-card p-[1.6cqw] shadow-[0_2.5cqw_3.5cqw_-1cqw_hsl(var(--ink)/0.5)]"
      aria-label={isFront ? `View ${product.name}` : `Turn the table to ${product.name}`}
      data-testid={`button-dish-${product.id}`}
    >
      <Photo src={product.imageUrl} alt="" tone={product.id} eager className="size-full rounded-full" />
    </motion.button>
  );
}

/** The logo's serving tray as a lazy Susan. Drag it, tap a plate, or use the arrows. */
export function Turntable({ products }: { products: Product[] }) {
  const count = products.length;
  const reduced = useReducedMotion();
  const [, setLocation] = useLocation();
  const turn = useMotionValue(reduced ? 0 : -1);
  const target = useRef(0);
  const panStart = useRef(0);
  const panned = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const [front, setFront] = useState(0);

  const goTo = (next: number) => {
    target.current = next;
    setFront(mod(next, count));
    if (reduced) turn.set(next);
    else animate(turn, next, { type: "spring", stiffness: 70, damping: 15, mass: 0.9 });
  };

  useEffect(() => {
    if (reduced) {
      turn.set(target.current);
      return;
    }
    const controls = animate(turn, target.current, { type: "spring", stiffness: 45, damping: 13 });
    return () => controls.stop();
  }, [turn, reduced]);

  const pick = (i: number) => {
    if (panned.current) return;
    if (i === front) {
      setLocation(`/products/${products[i].id}`);
      return;
    }
    let delta = mod(i - target.current, count);
    if (delta > count / 2) delta -= count;
    goTo(target.current + delta);
  };

  const onPan = (_: PointerEvent, info: PanInfo) => {
    const width = stage.current?.clientWidth ?? 400;
    turn.set(panStart.current - (info.offset.x / width) * 2.2);
  };

  const onPanEnd = (_: PointerEvent, info: PanInfo) => {
    goTo(Math.round(turn.get() - info.velocity.x / 1800));
    window.setTimeout(() => {
      panned.current = false;
    }, 60);
  };

  const current = products[front] ?? products[0];

  return (
    <div className="[container-type:inline-size]" role="group" aria-label="Featured dishes on the table">
      <motion.div
        ref={stage}
        onPanStart={() => {
          turn.stop();
          panStart.current = turn.get();
          panned.current = true;
        }}
        onPan={onPan}
        onPanEnd={onPanEnd}
        className="relative h-[72cqw] cursor-grab touch-pan-y select-none active:cursor-grabbing"
      >
        <Tray />
        {products.map((p, i) => (
          <Dish key={p.id} product={p} index={i} count={count} turn={turn} isFront={i === front} onPick={() => pick(i)} />
        ))}
      </motion.div>

      <div className="mt-3 flex items-center gap-3">
        {count > 1 ? (
          <button
            type="button"
            onClick={() => goTo(target.current - 1)}
            className="grid size-12 shrink-0 place-items-center rounded-full border-2 border-ink transition-colors hover:bg-ink hover:text-background"
            aria-label="Previous dish"
            data-testid="button-table-previous"
          >
            <ChevronLeft className="size-5" />
          </button>
        ) : null}
        <div className="min-w-0 flex-1 text-center" aria-live="polite">
          <p className="truncate font-display text-xl font-bold leading-tight sm:text-2xl" data-testid="text-front-dish">
            {current.name}
          </p>
          <p className="truncate text-sm text-muted-foreground">{current.vendorName}</p>
        </div>
        {count > 1 ? (
          <button
            type="button"
            onClick={() => goTo(target.current + 1)}
            className="grid size-12 shrink-0 place-items-center rounded-full border-2 border-ink transition-colors hover:bg-ink hover:text-background"
            aria-label="Next dish"
            data-testid="button-table-next"
          >
            <ChevronRight className="size-5" />
          </button>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <Price product={current} className="text-2xl" />
        {current.isSample ? <SampleBadge /> : null}
        <Link href={`/products/${current.id}`} className={cn(btn.primary, "min-h-11 px-5")} data-testid="link-front-dish">
          Make it yours <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

export function TurntableSkeleton() {
  return (
    <div className="[container-type:inline-size]" role="status" aria-label="Setting the table">
      <div className="relative h-[72cqw]">
        <Tray />
        <Bone className="absolute left-[29cqw] top-[28.5cqw] size-[42cqw] rounded-full border-[1.6cqw] border-card" />
      </div>
      <Bone className="mx-auto mt-4 h-7 w-52" />
      <Bone className="mx-auto mt-3 h-10 w-40 rounded-full" />
    </div>
  );
}
