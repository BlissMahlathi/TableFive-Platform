import { useState } from "react";
import { Link, useParams } from "wouter";
import { ArrowLeft, Check, Minus, Plus } from "lucide-react";
import {
  getGetProductQueryKey,
  useGetProduct,
  type ModifierGroup,
  type ModifierOption,
  type ProductDetail,
} from "@workspace/api-client-react";
import { Photo, Price, SampleNote } from "@/components/food";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { effectivePrice, errorMessage, errorStatus, formatRand, sentence } from "@/lib/format";
import { useAddToCart } from "@/lib/cart";
import { useSession, useTitle } from "@/hooks/use-session";
import { cn } from "@/lib/utils";

type Picks = Record<number, number[]>;
const MAX_QUANTITY = 20;

function defaultPicks(groups: ModifierGroup[]): Picks {
  return Object.fromEntries(
    groups.map((g) => [
      g.id,
      g.options
        .filter((o) => o.isDefault && o.isAvailable)
        .slice(0, g.maxSelect)
        .map((o) => o.id),
    ]),
  );
}

function ruleText(g: ModifierGroup): string {
  if (g.minSelect === 0) return g.maxSelect === 1 ? "Optional" : `Optional, up to ${g.maxSelect}`;
  if (g.minSelect === g.maxSelect) return `Choose ${g.minSelect}`;
  return `Choose ${g.minSelect} to ${g.maxSelect}`;
}

function deltaText(o: ModifierOption): string {
  if (!o.isAvailable) return "Unavailable";
  if (o.priceDeltaCents === 0) return "Included";
  return `${o.priceDeltaCents > 0 ? "+" : ""}${formatRand(o.priceDeltaCents)}`;
}

function Group({ group: g, picked, onChange }: { group: ModifierGroup; picked: number[]; onChange: (ids: number[]) => void }) {
  const single = g.maxSelect === 1;
  const missing = picked.length < g.minSelect;
  const full = !single && picked.length >= g.maxSelect;

  const toggle = (id: number) => {
    if (picked.includes(id)) {
      if (!single) onChange(picked.filter((x) => x !== id));
      return;
    }
    if (single) onChange([id]);
    else if (!full) onChange([...picked, id]);
  };

  return (
    <fieldset id={`group-${g.id}`} tabIndex={-1} className="scroll-mt-24 pt-8 outline-none" data-testid={`group-modifier-${g.id}`}>
      <legend className="float-left w-full">
        <span className="flex items-baseline justify-between gap-4">
          <span className="font-display text-2xl font-bold leading-tight">{g.name}</span>
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold",
              missing ? "bg-saffron" : g.minSelect > 0 ? "bg-leaf/25" : "text-muted-foreground",
            )}
            data-testid={`status-group-${g.id}`}
          >
            {!missing && g.minSelect > 0 ? <Check className="size-3.5" aria-hidden="true" /> : null}
            {ruleText(g)}
          </span>
        </span>
      </legend>
      <div className="clear-both" />
      {g.description ? <p className="mt-1 text-muted-foreground">{g.description}</p> : null}
      <div className={cn("mt-4", single ? "grid grid-cols-1 gap-2 min-[420px]:grid-cols-2" : "overflow-hidden rounded-2xl border border-input bg-card")}>
        {g.options.map((o) => {
          const on = picked.includes(o.id);
          const disabled = !o.isAvailable || (full && !on);
          return (
            <label
              key={o.id}
              className={cn(
                "relative flex min-h-14 items-center gap-3 px-4 py-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-tangerine",
                single ? "rounded-2xl border-2 transition-colors" : "border-b border-border last:border-b-0",
                single && (on ? "border-ink bg-ink text-background" : "border-border bg-card"),
                !single && on && "bg-saffron/20",
                disabled ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer",
                single && !disabled && !on && "hover:border-ink",
              )}
              data-testid={`option-${o.id}`}
            >
              <input
                type={single ? "radio" : "checkbox"}
                name={`group-${g.id}`}
                checked={on}
                disabled={disabled}
                onChange={() => toggle(o.id)}
                className="sr-only"
                data-testid={`input-option-${o.id}`}
              />
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-6 shrink-0 place-items-center border-2",
                  single ? "rounded-full" : "rounded-md",
                  on ? (single ? "border-tangerine bg-tangerine text-ink" : "border-ink bg-ink text-background") : "border-input",
                  disabled && !on && "opacity-50",
                )}
              >
                {on ? <Check className="size-4" strokeWidth={3} /> : null}
              </span>
              <span className={cn("min-w-0 flex-1 font-medium", !o.isAvailable && "line-through")}>{o.name}</span>
              <span className={cn("shrink-0 text-sm tabular-nums", on && single ? "text-background/80" : "text-muted-foreground")}>{deltaText(o)}</span>
            </label>
          );
        })}
      </div>
      {single && g.minSelect === 0 && picked.length ? (
        <button type="button" onClick={() => onChange([])} className="mt-2 min-h-11 text-sm font-semibold text-primary underline underline-offset-4" data-testid={`button-clear-group-${g.id}`}>
          Remove choice
        </button>
      ) : null}
      {full && g.options.length > g.maxSelect ? (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          That is the most you can choose. Untick one to swap it.
        </p>
      ) : null}
    </fieldset>
  );
}

function Builder({ detail }: { detail: ProductDetail }) {
  const { product: p, ingredients, allergens, portionInfo, modifierGroups, images } = detail;
  const { isSignedIn } = useSession();
  const addToCart = useAddToCart();
  const photos = [p.imageUrl, ...images].filter((url): url is string => !!url);
  const [photo, setPhoto] = useState(0);
  const [picks, setPicks] = useState<Picks>(() => defaultPicks(modifierGroups));
  const [quantity, setQuantity] = useState(1);
  const [instructions, setInstructions] = useState("");
  const [added, setAdded] = useState(false);

  const selectedOptionIds = modifierGroups.flatMap((g) => picks[g.id] ?? []);
  const extras = modifierGroups
    .flatMap((g) => g.options.filter((o) => picks[g.id]?.includes(o.id)))
    .reduce((sum, o) => sum + o.priceDeltaCents, 0);
  const total = (effectivePrice(p) + extras) * quantity;
  const missing = modifierGroups.filter((g) => (picks[g.id]?.length ?? 0) < g.minSelect);

  const handleAddToCart = () => {
    if (missing.length) {
      jump(missing[0]!.id);
      return;
    }
    setAdded(false);
    addToCart.mutate(
      { productId: p.id, quantity, modifierOptionIds: selectedOptionIds, instructions: instructions.trim() || null },
      { onSuccess: () => setAdded(true) },
    );
  };

  const jump = (id: number) => {
    const el = document.getElementById(`group-${id}`);
    el?.scrollIntoView({ block: "start" });
    el?.focus({ preventScroll: true });
  };

  return (
    <div className="lg:mx-auto lg:grid lg:max-w-[78rem] lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:px-10 lg:pt-10">
      <div className="relative lg:sticky lg:top-28 lg:self-start">
        <Link
          href={`/vendors/${p.vendorSlug}`}
          className="absolute left-4 top-4 z-10 inline-flex min-h-11 items-center gap-2 rounded-full bg-background px-4 font-semibold shadow-md"
          data-testid="link-back-vendor"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> {p.vendorName}
        </Link>
        <div className="tray-edge aspect-[1/1] max-h-[62dvh] w-full overflow-hidden lg:aspect-[4/5] lg:max-h-[calc(100dvh-10rem)] lg:rounded-t-[2rem]">
          <Photo src={photos[photo] ?? null} alt={p.name} tone={p.id} eager className="size-full" />
        </div>
        {photos.length > 1 ? (
          <div className="rail gap-2 px-5 pt-5 lg:px-0" role="group" aria-label="Photos">
            {photos.map((url, i) => (
              <button key={url} type="button" aria-label={`Show photo ${i + 1}`} aria-pressed={photo === i} onClick={() => setPhoto(i)}
                className={cn("size-16 overflow-hidden rounded-xl border-2", photo === i ? "border-ink" : "border-transparent")}>
                <Photo src={url} alt="" tone={p.id} className="size-full" />
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="px-4 pb-64 pt-9 sm:px-5 md:mx-auto md:max-w-2xl lg:mx-0 lg:max-w-none lg:px-0 lg:pb-0 lg:pt-0">
        <h1 className="text-4xl font-extrabold leading-[0.95] tracking-tight md:text-6xl" data-testid="text-product-name">
          {p.name}
        </h1>
        <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <Price product={p} className="text-3xl" />
          <span className="text-muted-foreground">
            {p.categoryName}, ready in about {p.prepMinutes} min
          </span>
        </div>
        <p className="mt-4 text-lg leading-relaxed">{p.description}</p>
        {p.dietary.length ? (
          <ul className="mt-4 flex flex-wrap gap-2" aria-label="Dietary">
            {p.dietary.map((d) => (
              <li key={d} className="rounded-full bg-leaf/20 px-3 py-1 text-sm font-medium">
                {sentence(d)}
              </li>
            ))}
          </ul>
        ) : null}
        {!p.isAvailable ? (
          <p className="mt-5 rounded-xl bg-coral/20 px-4 py-3 font-medium" role="status" data-testid="status-unavailable">
            This dish is unavailable right now. You can still look through the options.
          </p>
        ) : null}
        {p.isSample ? (
          <div className="mt-5">
            <SampleNote />
          </div>
        ) : null}

        {modifierGroups.map((g) => (
          <Group key={g.id} group={g} picked={picks[g.id] ?? []} onChange={(ids) => setPicks((prev) => ({ ...prev, [g.id]: ids }))} />
        ))}

        <section className="mt-10 border-t-2 border-ink pt-6" aria-labelledby="inside">
          <h2 id="inside" className="text-2xl font-bold">
            What is in it
          </h2>
          <dl className="mt-4 space-y-4">
            <div>
              <dt className="text-sm text-muted-foreground">Ingredients</dt>
              <dd className="mt-0.5" data-testid="text-ingredients">{ingredients.length ? sentence(ingredients.join(", ")) : "Not listed by the vendor."}</dd>
            </div>
            <div className="rounded-xl bg-saffron/25 px-4 py-3">
              <dt className="text-sm font-semibold">Allergens</dt>
              <dd className="mt-0.5" data-testid="text-allergens">
                {allergens.length ? sentence(allergens.join(", ")) : "None listed. Check with the vendor if you have an allergy."}
              </dd>
            </div>
            {portionInfo ? (
              <div>
                <dt className="text-sm text-muted-foreground">Portion</dt>
                <dd className="mt-0.5" data-testid="text-portion">{portionInfo}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="mt-8 border-t border-border pt-6" aria-labelledby="special-instructions-label">
          <label htmlFor="special-instructions" id="special-instructions-label" className="block font-display text-xl font-bold">
            Special instructions
          </label>
          <p className="mt-1 text-sm text-muted-foreground">Optional preparation notes for the kitchen (max 500 characters).</p>
          <textarea
            id="special-instructions"
            maxLength={500}
            rows={2}
            value={instructions}
            onChange={(e) => { setInstructions(e.target.value); setAdded(false); }}
            placeholder="e.g. No onions, sauce on the side"
            className="mt-3 w-full rounded-2xl border border-input bg-card px-4 py-3 text-base"
            data-testid="input-special-instructions"
          />
        </section>

        <div className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-ink bg-card px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 sm:px-4 lg:sticky lg:bottom-4 lg:mt-10 lg:rounded-[1.75rem] lg:border-2 lg:p-4" role="region" aria-label="Your meal">
          {missing.length ? (
            <p className="mb-2 flex flex-wrap items-center gap-x-2 text-sm" data-testid="status-missing-selections">
              <span className="font-semibold">Still to choose:</span>
              {missing.map((g) => (
                <button key={g.id} type="button" onClick={() => jump(g.id)} className="min-h-8 font-semibold text-primary underline underline-offset-4" data-testid={`button-jump-group-${g.id}`}>
                  {g.name}
                </button>
              ))}
            </p>
          ) : null}
          <div className="flex items-center gap-3">
            <div className="flex shrink-0 items-center rounded-full bg-secondary" role="group" aria-label="Quantity">
              <button type="button" onClick={() => setQuantity((n) => Math.max(1, n - 1))} disabled={quantity === 1} aria-label="One fewer" className="grid size-12 place-items-center rounded-full disabled:opacity-40" data-testid="button-quantity-minus">
                <Minus className="size-4" />
              </button>
              <output className="w-6 text-center font-display text-lg font-bold tabular-nums" aria-live="polite" data-testid="text-quantity">
                {quantity}
              </output>
              <button type="button" onClick={() => setQuantity((n) => Math.min(MAX_QUANTITY, n + 1))} disabled={quantity === MAX_QUANTITY} aria-label="One more" className="grid size-12 place-items-center rounded-full disabled:opacity-40" data-testid="button-quantity-plus">
                <Plus className="size-4" />
              </button>
            </div>
            <div className="min-w-0 flex-1 text-right" aria-live="polite" aria-atomic="true">
              <p className="text-xs text-muted-foreground">{missing.length ? "Total so far" : "Total"}</p>
              <p className="overflow-hidden font-display text-3xl font-extrabold leading-none tabular-nums" data-testid="text-total">
                <span key={total} className="tick">
                  {formatRand(total)}
                </span>
              </p>
            </div>
          </div>
          {addToCart.isError ? (
            <p role="alert" className="mt-2 text-sm font-medium text-destructive">
              {errorMessage(addToCart.error, "Could not add this dish to your cart.")}
            </p>
          ) : null}
          {added ? (
            <p role="status" className="mt-2 flex items-center justify-between gap-2 text-sm font-semibold text-foreground" data-testid="status-added-to-cart">
              <span>Added to your cart.</span>
              <Link href="/cart" className="text-primary underline underline-offset-4">View cart</Link>
            </p>
          ) : null}
          {!p.isAvailable ? (
            <button type="button" disabled className="mt-3 min-h-12 w-full cursor-not-allowed rounded-full bg-secondary px-5 font-semibold text-muted-foreground" data-testid="button-order-unavailable">
              Currently unavailable
            </button>
          ) : !isSignedIn ? (
            <Link href="/sign-in" className={`${btn.primary} mt-3 w-full`} data-testid="link-sign-in-to-order">
              Sign in to add to cart · {formatRand(total)}
            </Link>
          ) : (
            <button
              type="button"
              disabled={addToCart.isPending}
              onClick={handleAddToCart}
              className={`${btn.primary} mt-3 w-full`}
              data-testid="button-add-to-cart"
            >
              {addToCart.isPending
                ? "Adding..."
                : missing.length
                  ? `Choose ${missing[0]!.name}`
                  : `Add to cart · ${formatRand(total)}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ProductSkeleton() {
  return (
    <div className="lg:mx-auto lg:grid lg:max-w-[78rem] lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:px-10 lg:pt-10" role="status" aria-label="Loading dish">
      <Bone className="tray-edge aspect-square max-h-[62dvh] w-full lg:aspect-[4/5] lg:max-h-[calc(100dvh-10rem)]" />
      <div className="space-y-4 px-5 pt-9 lg:px-0">
        <Bone className="h-12 w-4/5" />
        <Bone className="h-8 w-28" />
        <Bone className="h-20 w-full" />
        <Bone className="h-14 w-full" />
        <Bone className="h-14 w-full" />
      </div>
    </div>
  );
}

export default function ProductPage() {
  const id = Number(useParams<{ id: string }>().id);
  const valid = Number.isInteger(id) && id > 0;
  const { data, isLoading, error, refetch } = useGetProduct(id, {
    query: {
      enabled: valid,
      queryKey: getGetProductQueryKey(id),
      retry: (count, err) => errorStatus(err) !== 404 && count < 2,
    },
  });
  useTitle(data?.product.name ?? "Dish");

  if (isLoading) return <ProductSkeleton />;
  if (data) return <Builder key={data.product.id} detail={data} />;
  if (!valid || errorStatus(error) === 404)
    return (
      <EmptyState
        heading="h1"
        title="This plate is gone"
        body="The dish may have been taken off the menu."
        action={
          <Link href="/explore" className={btn.ink} data-testid="link-explore">
            Find something else
          </Link>
        }
      />
    );
  return <ErrorState title="This dish did not load" onRetry={() => void refetch()} />;
}
