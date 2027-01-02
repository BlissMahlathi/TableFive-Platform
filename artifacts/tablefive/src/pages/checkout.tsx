import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Clock3, Landmark, MapPin, Navigation, ShieldCheck, Copy, Truck } from "lucide-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { useSession, useTitle } from "@/hooks/use-session";
import { CART_QUERY_KEY } from "@/lib/cart";
import { errorMessage, formatDate, formatRand } from "@/lib/format";
import {
  getGetCartQueryKey,
  getListCustomerOrdersQueryKey,
  useCreateCartDeliveryQuote,
  useCreateCheckout,
  useGetCart,
} from "@workspace/api-client-react";
import type { CartDeliveryQuoteResponse, OrderRecord } from "@workspace/api-client-react";

const BATCH_WAVES = [
  { name: "12:30 PM Lunch", detail: "Campus lunch delivery" },
  { name: "1:30 PM Late Lunch", detail: "A quieter lunch run" },
  { name: "6:00 PM Dinner", detail: "Evening delivery" },
  { name: "9:00 PM Study Wave", detail: "For the late study session" },
];

function TransferOrderConfirmation({ orders }: { orders: OrderRecord[] }) {
  return (
    <main className="shell max-w-3xl pb-16 pt-8 md:pt-12" data-testid="checkout-confirmation">
      <div className="rounded-[2rem] border border-leaf/30 bg-card p-5 md:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-1 size-7 shrink-0 text-leaf" aria-hidden="true" />
          <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-leaf">Order placed</p><h1 className="mt-1 font-display text-3xl font-extrabold">Pay each kitchen directly</h1><p className="mt-2 text-sm text-muted-foreground">Use the exact reference and amount shown for each vendor. Your order stays pending until the vendor manually confirms receipt.</p></div>
        </div>
        <div className="mt-6 space-y-4">
          {orders.map((order) => (
            <article key={order.id} className="rounded-2xl border border-border bg-background p-4" data-testid={`card-transfer-order-${order.id}`}>
              <div className="flex flex-wrap justify-between gap-2"><h2 className="font-bold" data-testid={`text-order-vendor-${order.id}`}>{order.storeName}</h2><span className="rounded-full bg-saffron/30 px-3 py-1 text-xs font-semibold capitalize" data-testid={`status-order-transfer-${order.id}`}>{order.bankTransfer?.status ?? "pending"}</span></div>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Exact transfer reference</p>
              <p className="mt-1 break-all font-mono text-lg font-bold" data-testid={`text-order-reference-${order.id}`}>{order.bankTransfer?.reference ?? "Available in order details"}</p>
              <p className="mt-2 font-display text-2xl font-extrabold tabular-nums" data-testid={`text-order-amount-${order.id}`}>{formatRand(order.bankTransfer?.amountCents ?? order.totalCents)}</p>
              {order.bankTransfer?.status === "pending" && order.bankTransfer.instructions ? <dl className="mt-4 grid gap-2 rounded-xl bg-secondary/50 p-3 text-sm sm:grid-cols-2">
                <div><dt className="text-muted-foreground">Bank</dt><dd className="font-semibold">{order.bankTransfer.instructions.bankName}</dd></div>
                <div><dt className="text-muted-foreground">Account holder</dt><dd className="font-semibold">{order.bankTransfer.instructions.accountHolderName}</dd></div>
                <div><dt className="text-muted-foreground">Account number</dt><dd className="font-mono font-semibold">{order.bankTransfer.instructions.accountNumber}</dd></div>
                <div><dt className="text-muted-foreground">Account type</dt><dd className="font-semibold capitalize">{order.bankTransfer.instructions.accountType}</dd></div>
                {order.bankTransfer.instructions.branchCode ? <div><dt className="text-muted-foreground">Branch code</dt><dd className="font-mono font-semibold">{order.bankTransfer.instructions.branchCode}</dd></div> : null}
              </dl> : <p className="mt-3 text-sm text-muted-foreground">Transfer instructions are available on your order detail.</p>}
              <Link href={`/orders/${order.id}`} className="mt-4 inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline underline-offset-4" data-testid={`link-order-details-${order.id}`}>Open order details <Copy className="size-4" /></Link>
            </article>
          ))}
        </div>
        <Link href="/orders" className={`${btn.primary} mt-6 w-full`} data-testid="link-view-orders">View all orders</Link>
      </div>
    </main>
  );
}

type Coordinates = { latitude: number; longitude: number };
type Fulfilment = "collection" | "delivery";

export default function CheckoutPage() {
  useTitle("Checkout");
  const queryClient = useQueryClient();
  const { isLoaded, isSignedIn } = useSession();
  const cart = useGetCart({
    query: { enabled: isLoaded && isSignedIn, queryKey: getGetCartQueryKey() },
  });
  const [fulfilmentByStore, setFulfilmentByStore] = useState<Record<number, Fulfilment>>({});
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [batchWave, setBatchWave] = useState(BATCH_WAVES[0]!.name);
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [locationError, setLocationError] = useState("");
  const [locating, setLocating] = useState(false);
  const [quotes, setQuotes] = useState<CartDeliveryQuoteResponse | null>(null);
  const [placedOrders, setPlacedOrders] = useState<OrderRecord[] | null>(null);
  const [checkoutKey] = useState(() => crypto.randomUUID());
  const checkout = useCreateCheckout();
  const quoteDelivery = useCreateCartDeliveryQuote();

  if (!isLoaded || (isSignedIn && cart.isLoading)) {
    return <main className="shell pt-10" role="status" aria-label="Loading checkout"><Bone className="h-12 w-48" /><Bone className="mt-8 h-96 rounded-3xl" /></main>;
  }
  if (!isSignedIn) return <EmptyState heading="h1" title="Sign in to checkout" body="Sign in to place your order and keep track of each vendor transfer." action={<Link href="/sign-in" className={btn.primary}>Sign in</Link>} />;
  if (cart.isError) return <ErrorState title="Your cart did not load" onRetry={() => void cart.refetch()} />;
  if (placedOrders) return <TransferOrderConfirmation orders={placedOrders} />;

  const data = cart.data;
  if (!data || !data.items.length) return <EmptyState heading="h1" title="Your cart is empty" body="Add a meal before heading to checkout." action={<Link href="/explore" className={btn.primary}>Explore food</Link>} />;

  const transferReady = data.directTransferEnabled && data.vendors.every((vendor) => vendor.directTransferReady);
  const canUseDelivery = data.directTransferDeliveryEnabled;
  const methodFor = (storeId: number, offersCollection: boolean): Fulfilment => {
    const chosen = fulfilmentByStore[storeId];
    if (!canUseDelivery) return "collection";
    return chosen ?? (offersCollection ? "collection" : "delivery");
  };
  const anyDelivery = canUseDelivery && data.vendors.some((vendor) => methodFor(vendor.storeId, vendor.offersCollection) === "delivery");
  const quoteFor = (storeId: number) => quotes?.vendors.find((item) => item.storeId === storeId);
  const missingCollection = data.vendors.some((vendor) => !canUseDelivery && !vendor.offersCollection);
  const deliveryFeeTotal = data.vendors.reduce((sum, vendor) =>
    sum + (methodFor(vendor.storeId, vendor.offersCollection) === "delivery" && quoteFor(vendor.storeId)?.deliveryAvailable
      ? quoteFor(vendor.storeId)!.deliveryFeeCents
      : 0), 0);
  const grandTotal = data.subtotalCents + deliveryFeeTotal;
  const hasUnavailable = data.items.some((item) => !item.isAvailable);
  const quoteReady = !anyDelivery || data.vendors.filter((vendor) => methodFor(vendor.storeId, vendor.offersCollection) === "delivery").every((vendor) => {
    const quote = quoteFor(vendor.storeId);
    return quote?.deliveryAvailable === true && quote.status !== "below_minimum";
  });
  const busy = checkout.isPending;
  const canSubmit = !busy && !quoteDelivery.isPending && transferReady && !missingCollection && !hasUnavailable && quoteReady && (!anyDelivery || deliveryAddress.trim().length >= 5);

  const runQuote = (location: Coordinates | null = coordinates) => {
    if (!canUseDelivery) return;
    setQuotes(null);
    quoteDelivery.mutate({ data: location ? { latitude: location.latitude, longitude: location.longitude } : {} }, {
      onSuccess: (result) => setQuotes(result),
    });
  };
  const selectMethod = (storeId: number, method: Fulfilment) => {
    setFulfilmentByStore((current) => ({ ...current, [storeId]: method }));
    if (method === "delivery" && canUseDelivery) runQuote();
    if (method === "collection" && !data.vendors.some((vendor) => vendor.storeId !== storeId && methodFor(vendor.storeId, vendor.offersCollection) === "delivery")) setQuotes(null);
  };
  const shareLocation = () => {
    setLocationError("");
    if (!navigator.geolocation) {
      setLocationError("Location sharing is not available in this browser. Address-only delivery may still be available from vendors using legacy rules.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition((position) => {
      const point = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      setCoordinates(point);
      setLocating(false);
      runQuote(point);
    }, (error) => {
      setLocating(false);
      setLocationError(error.code === error.PERMISSION_DENIED
        ? "Location access was not allowed. Address-only delivery may still be available from vendors using legacy rules; allow access to check time-based delivery coverage."
        : "We could not get your location. Check your device settings and try again.");
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  };
  const submit = () => {
    if (!canSubmit) return;
    checkout.mutate({
      data: {
        fulfilmentByStore: Object.fromEntries(data.vendors.map((vendor) => [vendor.storeId, methodFor(vendor.storeId, vendor.offersCollection)])),
        ...(anyDelivery ? {
          deliveryAddress: deliveryAddress.trim(),
          batchWave: batchWave.trim(),
          deliveryInstructions: deliveryInstructions.trim() || undefined,
          ...(coordinates ? { deliveryLatitude: coordinates.latitude, deliveryLongitude: coordinates.longitude } : {}),
        } : {}),
        paymentMethod: "bank_transfer",
        checkoutKey,
      },
    }, {
      onSuccess: (response) => {
        setPlacedOrders(response.orders);
        void queryClient.invalidateQueries({ queryKey: getListCustomerOrdersQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetCartQueryKey() });
        void queryClient.invalidateQueries({ queryKey: CART_QUERY_KEY });
      },
    });
  };

  return (
    <main className="shell max-w-3xl pb-16 pt-8 md:pt-12" data-testid="page-checkout">
      <Link href="/cart" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted-foreground transition-colors hover:text-ink" data-testid="link-back-to-cart"><ArrowLeft className="size-4" aria-hidden="true" /> Back to cart</Link>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Campus kitchens · South Africa</p><h1 className="mt-2 font-display text-4xl font-extrabold tracking-tight md:text-5xl">Checkout</h1></div>
        <p className="rounded-full bg-secondary px-3 py-1.5 text-sm font-semibold tabular-nums" data-testid="text-checkout-item-count">{data.itemCount} item(s)</p>
      </div>

      {checkout.error ? <p role="alert" className="mt-6 rounded-2xl bg-destructive/10 px-4 py-3 text-sm font-semibold text-destructive" data-testid="error-checkout">{errorMessage(checkout.error, "Checkout did not complete.")}</p> : null}

      <section className="mt-8" aria-labelledby="kitchens-title">
        <div className="flex items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">One order per kitchen</p><h2 id="kitchens-title" className="mt-1 font-display text-2xl font-extrabold">Choose fulfilment</h2></div><span className="text-xs font-semibold text-muted-foreground">Each vendor fulfils separately</span></div>
        <div className="mt-4 space-y-3">
          {data.vendors.map((vendor) => {
            const method = methodFor(vendor.storeId, vendor.offersCollection);
            const quote = quoteFor(vendor.storeId);
            const canChooseDelivery = canUseDelivery && vendor.offersDelivery;
            const quoteTone = quote?.deliveryAvailable ? "border-leaf/30 bg-leaf/10 text-foreground" : "border-saffron/40 bg-saffron/15 text-foreground";
            return (
              <article key={vendor.storeId} className="rounded-3xl border border-border bg-card p-4 md:p-5" data-testid={`card-checkout-vendor-${vendor.storeId}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h3 className="font-display text-xl font-bold" data-testid={`text-checkout-vendor-${vendor.storeId}`}>{vendor.storeName}</h3><p className="mt-1 text-sm text-muted-foreground">{vendor.itemCount} item(s) <span aria-hidden="true">·</span> {formatRand(vendor.subtotalCents)}</p></div>
                  <div className="flex flex-wrap gap-2" role="group" aria-label={`Fulfilment for ${vendor.storeName}`}>
                    {vendor.offersCollection ? <button type="button" onClick={() => selectMethod(vendor.storeId, "collection")} aria-pressed={method === "collection"} className={`min-h-11 rounded-full border px-4 text-sm font-semibold transition-colors ${method === "collection" ? "border-ink bg-ink text-background" : "border-input bg-background hover:bg-secondary"}`} data-testid={`button-collection-${vendor.storeId}`}>Collect · free</button> : null}
                    {canChooseDelivery ? <button type="button" onClick={() => selectMethod(vendor.storeId, "delivery")} aria-pressed={method === "delivery"} className={`min-h-11 rounded-full border px-4 text-sm font-semibold transition-colors ${method === "delivery" ? "border-ink bg-ink text-background" : "border-input bg-background hover:bg-secondary"}`} data-testid={`button-delivery-${vendor.storeId}`}><Truck className="mr-1 inline size-4" /> Deliver</button> : null}
                  </div>
                </div>
                {!canUseDelivery ? <p className="mt-3 rounded-xl bg-secondary/50 p-3 text-sm text-muted-foreground" data-testid={`status-collection-only-${vendor.storeId}`}>Bank-transfer orders currently support collection only.</p> : null}
                {!canUseDelivery && !vendor.offersCollection ? <p className="mt-2 text-sm font-semibold text-destructive" data-testid={`error-no-collection-${vendor.storeId}`}>This vendor does not currently offer collection, so bank-transfer checkout cannot continue.</p> : null}
                {method === "delivery" || (anyDelivery && Boolean(quote)) ? (
                  <div className={`mt-4 rounded-2xl border p-3 ${quote ? quoteTone : "border-border bg-background"}`} data-testid={`status-delivery-quote-${vendor.storeId}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0"><p className="text-sm font-semibold">{quote ? quote.message : quoteDelivery.isPending ? "Checking this kitchen’s delivery rules…" : "Delivery quote needed"}</p>
                        {quote?.distanceMeters !== null && quote?.distanceMeters !== undefined ? <p className="mt-1 text-xs text-muted-foreground">{(quote.distanceMeters / 1000).toFixed(1)} km away{quote.radiusMeters ? ` · within ${(quote.radiusMeters / 1000).toFixed(1)} km service radius` : ""}</p> : null}
                        {quote?.activeWindowEndsAt ? <p className="mt-1 text-xs text-muted-foreground">Current window ends {formatDate(quote.activeWindowEndsAt, true)} (South African time)</p> : null}
                        {!quote?.deliveryAvailable && quote?.nextOpenAt ? <p className="mt-1 text-xs text-muted-foreground">Next delivery window {formatDate(quote.nextOpenAt, true)}</p> : null}
                        {quote?.minimumOrderCents ? <p className="mt-1 text-xs text-muted-foreground">Minimum order {formatRand(quote.minimumOrderCents)}</p> : null}
                      </div>
                      <span className="shrink-0 rounded-full bg-card/75 px-3 py-1 text-xs font-bold capitalize" data-testid={`text-quote-status-${vendor.storeId}`}>{quote?.status?.replaceAll("_", " ") ?? (quoteDelivery.isPending ? "checking" : "not checked")}</span>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-current/10 pt-3 text-sm"><span className="text-muted-foreground">{method === "collection" ? "Collection fee" : "Delivery fee"}</span><strong className="tabular-nums" data-testid={`text-delivery-fee-${vendor.storeId}`}>{method === "collection" ? "R0 · free" : quote?.deliveryAvailable ? (quote.deliveryFeeCents === 0 ? "Free" : formatRand(quote.deliveryFeeCents)) : "—"}</strong></div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
        {!canUseDelivery ? <p className="mt-4 rounded-xl bg-secondary/50 p-3 text-sm text-muted-foreground" data-testid="status-delivery-gate">Delivery is not enabled for bank-transfer orders yet. You can continue with collection where a kitchen offers it.</p> : null}
      </section>

      {anyDelivery ? (
        <>
          <section className="mt-7 rounded-3xl border border-border bg-card p-5 md:p-6" aria-labelledby="delivery-location-title">
            <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-teal/15 text-ink"><MapPin className="size-5" /></span><div><h2 id="delivery-location-title" className="font-display text-xl font-extrabold">Where should the orders go?</h2><p className="mt-1 text-sm text-muted-foreground">Each kitchen delivers separately. One shared destination is used for all delivery vendors.</p></div></div>
            <button type="button" onClick={shareLocation} disabled={locating || quoteDelivery.isPending} className={`${btn.outline} mt-4 w-full sm:w-auto`} data-testid="button-share-location"><Navigation className="size-4" />{locating ? "Finding your location…" : coordinates ? "Refresh location & quotes" : "Use my location & check quotes"}</button>
            {coordinates ? <p className="mt-3 rounded-xl border border-leaf/30 bg-leaf/10 px-3 py-2 text-sm font-medium" role="status" data-testid="status-location-shared">Location shared for delivery quotes. Precise coordinates will be saved with the order so each kitchen can fulfil it.</p> : <p className="mt-3 text-xs text-muted-foreground" data-testid="text-location-privacy">Your location is requested only after you tap the button. Precise coordinates are used for quotes and, if shared, saved with the order for fulfilment.</p>}
            {locationError ? <p role="alert" className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="error-location">{locationError}</p> : null}
            <p className="mt-4 text-sm text-muted-foreground" data-testid="text-delivery-address-guidance">GPS checks distance; it does not replace your drop point. Enter a building, residence, street address, or campus landmark for the kitchens.</p>
            <label className="mt-2 block"><span className="mb-1.5 block text-sm font-semibold">Delivery address or campus drop point</span><input required minLength={5} value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} maxLength={300} placeholder="Building, residence, street address, or campus landmark" className="min-h-12 w-full rounded-2xl border border-input bg-background px-4" data-testid="input-delivery-address" /></label>
            <label className="mt-3 block"><span className="mb-1.5 block text-sm font-semibold">Delivery instructions <span className="font-normal text-muted-foreground">optional</span></span><textarea value={deliveryInstructions} onChange={(event) => setDeliveryInstructions(event.target.value)} maxLength={300} rows={2} placeholder="Gate code, entrance, or where to meet" className="w-full rounded-2xl border border-input bg-background px-4 py-3" data-testid="input-delivery-instructions" /></label>
            <button type="button" onClick={() => runQuote()} disabled={quoteDelivery.isPending} className="mt-3 min-h-11 rounded-full px-4 text-sm font-semibold text-primary underline underline-offset-4 disabled:opacity-60" data-testid="button-refresh-delivery-quotes">{quoteDelivery.isPending ? "Updating quotes…" : "Refresh delivery quotes"}</button>
            {quoteDelivery.isError ? <p role="alert" className="mt-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="error-delivery-quotes">{errorMessage(quoteDelivery.error, "Delivery quotes could not be checked. Try again.")}</p> : null}
          </section>
          <section className="mt-7" aria-labelledby="batch-wave-title">
            <h2 id="batch-wave-title" className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground"><Clock3 className="size-4" /> Delivery timing</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {BATCH_WAVES.map((wave) => <button key={wave.name} type="button" onClick={() => setBatchWave(wave.name)} aria-pressed={batchWave === wave.name} className={`rounded-2xl border-2 p-4 text-left transition-colors ${batchWave === wave.name ? "border-ink bg-ink text-background" : "border-border bg-card hover:border-ink"}`} data-testid={`button-batch-wave-${wave.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`}><span className="font-bold">{wave.name}</span><span className={`mt-1 block text-xs ${batchWave === wave.name ? "text-background/75" : "text-muted-foreground"}`}>{wave.detail}</span></button>)}
            </div>
          </section>
        </>
      ) : null}

      <section className="mt-8 rounded-3xl border border-border bg-card p-5" aria-labelledby="summary-title">
        <div className="flex items-center justify-between border-b border-border pb-4"><h2 id="summary-title" className="font-display text-xl font-extrabold">Order summary</h2><span className="text-sm text-muted-foreground" data-testid="text-summary-item-count">{data.itemCount} item(s)</span></div>
        <ul className="divide-y divide-border">
          {data.items.map((item) => <li key={item.id} className="flex justify-between gap-4 py-3 text-sm" data-testid={`row-checkout-item-${item.id}`}><span><strong>{item.quantity}×</strong> {item.productName}</span><span className="shrink-0 font-semibold tabular-nums">{formatRand(item.lineTotalCents)}</span></li>)}
        </ul>
        <dl className="mt-2 space-y-2 border-t border-border pt-4 text-sm">
          <div className="flex justify-between"><dt className="text-muted-foreground">Food subtotal</dt><dd className="font-semibold tabular-nums" data-testid="text-food-subtotal">{formatRand(data.subtotalCents)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Vendor delivery fees</dt><dd className="font-semibold tabular-nums" data-testid="text-delivery-fee-total">{formatRand(deliveryFeeTotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">TableFive commission</dt><dd className="font-semibold tabular-nums">R0</dd></div>
          <div className="flex justify-between border-t border-border pt-3 text-base font-extrabold"><dt>Total due</dt><dd className="tabular-nums" data-testid="text-checkout-total">{formatRand(grandTotal)}</dd></div>
        </dl>
      </section>

      <section className="mt-8" aria-labelledby="payment-title">
        <div className="flex items-center justify-between gap-3"><h2 id="payment-title" className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">Payment method</h2><span className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground"><ShieldCheck className="size-4" /> Manual vendor transfer</span></div>
        <div className="mt-3 flex items-start gap-4 rounded-2xl border-2 border-ink bg-card p-4"><Landmark className="size-6 shrink-0" aria-hidden="true" /><div><p className="font-bold">Bank transfer to each vendor</p><p className="mt-1 text-sm text-muted-foreground">Each kitchen has its own reference and amount. Paystack online checkout is paused. Bank transfers are confirmed manually by vendors, not by a payment provider.</p></div></div>
        {!data.directTransferEnabled ? <p className="mt-3 rounded-xl bg-secondary/60 p-4 text-sm text-muted-foreground" data-testid="status-transfer-disabled">Bank-transfer checkout is currently disabled by the marketplace.</p>
          : !transferReady ? <div className="mt-3 rounded-xl bg-secondary/60 p-4 text-sm text-muted-foreground" data-testid="status-vendor-transfer-pending"><p className="font-semibold text-foreground">A vendor account still needs approval.</p><ul className="mt-2 space-y-1">{data.vendors.filter((vendor) => !vendor.directTransferReady).map((vendor) => <li key={vendor.storeId}>{vendor.storeName}: {vendor.directTransferStatus.replaceAll("_", " ")}</li>)}</ul></div> : null}
      </section>

      {anyDelivery && !quoteReady ? <p className="mt-5 rounded-xl border border-saffron/40 bg-saffron/15 px-4 py-3 text-sm font-medium" role="status" data-testid="status-delivery-selection-blocked">A delivery quote is required for each selected kitchen. If a kitchen cannot deliver to this destination or the order is below its minimum, choose collection or update the destination.</p> : null}
      <button type="button" onClick={submit} disabled={!canSubmit} className={`${btn.primary} mt-8 w-full`} data-testid="button-bank-transfer-checkout">{busy ? "Placing your order…" : `Place order · ${formatRand(grandTotal)}`}</button>
      <p className="mt-3 text-center text-xs text-muted-foreground" data-testid="text-transfer-checkout-note">You will receive a separate payment reference for every vendor in your cart.</p>
    </main>
  );
}
