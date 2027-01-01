import { Link } from "wouter";
import { Minus, Plus, ShoppingBag, Trash2, Users } from "lucide-react";
import { Photo } from "@/components/food";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { useSession, useTitle } from "@/hooks/use-session";
import { useCart, useClearCart, useRemoveCartItem, useUpdateCartItem } from "@/lib/cart";
import { errorMessage, formatRand } from "@/lib/format";

export default function CartPage() {
  useTitle("Your cart");
  const { isLoaded, isSignedIn } = useSession();
  const cart = useCart();
  const updateItem = useUpdateCartItem();
  const removeItem = useRemoveCartItem();
  const clearCart = useClearCart();

  if (!isLoaded || (isSignedIn && cart.isLoading)) {
    return (
      <main className="shell pt-10" role="status" aria-label="Loading cart">
        <Bone className="h-12 w-48" />
        <Bone className="mt-8 h-48 rounded-3xl" />
      </main>
    );
  }

  if (!isSignedIn) {
    return (
      <EmptyState
        heading="h1"
        title="Sign in to view your cart"
        body="Save meals across multiple kitchens and come back to them on any device."
        action={<Link href="/sign-in" className={btn.primary}>Sign in</Link>}
      />
    );
  }

  if (cart.isError) {
    return <ErrorState title="Your cart did not load" onRetry={() => void cart.refetch()} />;
  }

  const data = cart.data;
  if (!data || data.vendors.length === 0) {
    return (
      <EmptyState
        heading="h1"
        title="Your cart is empty"
        body="Explore independent kitchens around TableFive and customise a plate to add it here."
        action={<Link href="/explore" className={btn.primary} data-testid="link-explore-from-cart">Explore food</Link>}
      />
    );
  }

  const busy = updateItem.isPending || removeItem.isPending || clearCart.isPending;
  const actionError = updateItem.error ?? removeItem.error ?? clearCart.error;
  const hasUnavailable = data.items.some((item) => !item.isAvailable);

  return (
    <main className="shell pb-16 pt-10 md:pt-14">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-semibold uppercase tracking-[0.12em] text-primary">Cart</p>
          <h1 className="mt-2 text-5xl font-extrabold leading-none tracking-tight md:text-6xl" data-testid="text-cart-heading">
            Your plates ({data.itemCount})
          </h1>
          <p className="mt-3 max-w-xl text-muted-foreground">
            Orders are grouped separately by kitchen so every vendor receives only their own items.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => clearCart.mutate()}
          className="inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-ink disabled:opacity-50"
          data-testid="button-clear-cart"
        >
          <Trash2 className="size-4" aria-hidden="true" />
          Clear cart
        </button>
      </div>

      {actionError ? (
        <p role="alert" className="mt-6 rounded-xl bg-destructive/10 px-4 py-3 font-medium text-destructive">
          {errorMessage(actionError, "Could not update your cart.")}
        </p>
      ) : null}

      <div className="mt-10 space-y-8">
        {data.vendors.map((vendor) => (
          <section
            key={vendor.storeId}
            className="rounded-3xl border-2 border-border bg-card p-5 md:p-7"
            aria-labelledby={`cart-vendor-${vendor.storeId}`}
            data-testid={`cart-vendor-${vendor.storeId}`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-4">
              <div>
                <h2 id={`cart-vendor-${vendor.storeId}`} className="font-display text-2xl font-extrabold">
                  <Link href={`/vendors/${vendor.storeSlug}`} className="transition-colors hover:text-primary hover:underline">
                    {vendor.storeName}
                  </Link>
                </h2>
                <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold text-muted-foreground">
                  {vendor.offersCollection ? <span className="rounded-full bg-secondary px-3 py-1">Collection available</span> : null}
                  {vendor.offersDelivery ? <span className="rounded-full bg-secondary px-3 py-1">Delivery available</span> : null}
                </div>
              </div>
              <p className="font-display text-xl font-bold tabular-nums">{formatRand(vendor.subtotalCents)}</p>
            </div>

            <ul className="divide-y divide-border">
              {vendor.items.map((item) => (
                <li key={item.id} className="flex flex-col gap-4 py-5 sm:flex-row sm:items-start" data-testid={`cart-item-${item.id}`}>
                  <Link href={`/products/${item.productId}`} className="shrink-0">
                    <Photo src={item.imageUrl} alt={item.productName} tone={item.productId} className="size-24 rounded-2xl" />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-lg font-bold">
                        <Link href={`/products/${item.productId}`} className="transition-colors hover:text-primary hover:underline">
                          {item.productName}
                        </Link>
                      </h3>
                      <p className="font-display text-lg font-bold tabular-nums">{formatRand(item.lineTotalCents)}</p>
                    </div>
                    {!item.isAvailable ? (
                      <p className="mt-1 text-sm font-semibold text-destructive">
                        This item or one of its options is currently unavailable.
                      </p>
                    ) : null}
                    {item.modifiers.length ? (
                      <ul className="mt-1.5 space-y-0.5 text-sm text-muted-foreground">
                        {item.modifiers.map((mod) => (
                          <li key={mod.optionId}>
                            {mod.groupName}: {mod.optionName}
                            {mod.priceDeltaCents > 0 ? ` (+${formatRand(mod.priceDeltaCents)})` : ""}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {item.instructions ? (
                      <p className="mt-2 rounded-xl bg-secondary/60 px-3 py-1.5 text-sm italic text-muted-foreground">
                        Note: {item.instructions}
                      </p>
                    ) : null}
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <div className="flex items-center rounded-full bg-secondary" role="group" aria-label={`Quantity for ${item.productName}`}>
                        <button
                          type="button"
                          disabled={busy || item.quantity <= 1}
                          onClick={() => updateItem.mutate({ id: item.id, quantity: item.quantity - 1 })}
                          aria-label="Decrease quantity"
                          className="grid size-10 place-items-center rounded-full transition-colors hover:bg-background disabled:opacity-40"
                          data-testid={`button-cart-minus-${item.id}`}
                        >
                          <Minus className="size-4" />
                        </button>
                        <output className="w-7 text-center font-display font-bold tabular-nums">{item.quantity}</output>
                        <button
                          type="button"
                          disabled={busy || item.quantity >= 20}
                          onClick={() => updateItem.mutate({ id: item.id, quantity: item.quantity + 1 })}
                          aria-label="Increase quantity"
                          className="grid size-10 place-items-center rounded-full transition-colors hover:bg-background disabled:opacity-40"
                          data-testid={`button-cart-plus-${item.id}`}
                        >
                          <Plus className="size-4" />
                        </button>
                      </div>
                      <Link
                        href={`/products/${item.productId}`}
                        className="inline-flex min-h-10 items-center px-2 text-sm font-semibold text-primary underline underline-offset-4"
                      >
                        Customise again
                      </Link>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => removeItem.mutate(item.id)}
                        className="ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive disabled:opacity-40"
                        data-testid={`button-cart-remove-${item.id}`}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        Remove
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <section className="mt-8 rounded-3xl border-2 border-ink bg-card p-6 md:flex md:items-center md:justify-between md:gap-8">
        <div>
          <p className="text-sm text-muted-foreground">Subtotal {formatRand(data.subtotalCents)}</p>
          <p className="mt-1 font-display text-4xl font-extrabold tabular-nums" data-testid="text-cart-subtotal">
            {formatRand(data.subtotalCents)}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">Delivery and payment options are chosen at checkout.</p>
        </div>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row md:mt-0">
          <Link href="/group-cart" className={btn.outline} data-testid="link-group-cart">
            <Users className="size-4" aria-hidden="true" /> Group cart
          </Link>
          {hasUnavailable ? (
            <button type="button" disabled className={btn.primary} data-testid="button-place-order">
              <ShoppingBag className="size-4" aria-hidden="true" /> Proceed to checkout
            </button>
          ) : (
            <Link href="/checkout" className={btn.primary} data-testid="button-place-order">
              <ShoppingBag className="size-4" aria-hidden="true" /> Proceed to checkout
            </Link>
          )}
        </div>
      </section>
      {hasUnavailable ? <p className="mt-3 text-sm font-semibold text-destructive">Remove unavailable items before checkout.</p> : null}
    </main>
  );
}
