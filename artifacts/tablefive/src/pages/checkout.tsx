import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Clock, CreditCard, MapPin, ShieldCheck } from "lucide-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { useSession, useTitle } from "@/hooks/use-session";
import { CART_QUERY_KEY, useCart } from "@/lib/cart";
import { errorMessage, formatRand } from "@/lib/format";
import type { PaymentMethod } from "@/lib/orders";

const DROP_ZONES = [
  { name: "Main Res Gate", detail: "Block B / C Quad entrance" },
  { name: "Library Quad", detail: "West bench near coffee kiosk" },
  { name: "Block B/C Lobby", detail: "Ground floor reception desk" },
  { name: "Science Block", detail: "Main courtyard steps" },
];

const BATCH_WAVES = [
  { name: "12:30 PM Lunch", detail: "Fastest wave" },
  { name: "1:30 PM Late Lunch", detail: "R5 flat delivery" },
  { name: "6:00 PM Dinner", detail: "R5 flat delivery" },
  { name: "9:00 PM Study Wave", detail: "R5 flat delivery" },
];

type CheckoutResponse = {
  checkout: { id: number; paymentMethod: PaymentMethod; status?: "pending" | "paid" | "cancelled" };
  paymentMethod: PaymentMethod;
  error?: string;
};

type InitializationResponse = {
  authorizationUrl: string;
  reference: string;
  error?: string;
};

export default function CheckoutPage() {
  useTitle("Checkout");
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { isLoaded, isSignedIn } = useSession();
  const cart = useCart();
  const [fulfilmentByStore, setFulfilmentByStore] = useState<Record<number, "collection" | "delivery">>({});
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [batchWave, setBatchWave] = useState(BATCH_WAVES[0]!.name);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("online");
  const [pendingCheckout, setPendingCheckout] = useState<CheckoutResponse["checkout"] | null>(null);
  const [checkoutKey] = useState(() => crypto.randomUUID());

  const initialize = useMutation({
    mutationFn: async (checkoutId: number) => {
      const response = await fetch("/api/payments/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checkoutId, callbackUrl: `${window.location.origin}/orders` }),
      });
      const body = await response.json().catch(() => ({})) as InitializationResponse;
      if (!response.ok) throw new Error(body.error ?? "Paystack could not be opened.");
      return body;
    },
    onSuccess: (body) => window.location.assign(body.authorizationUrl),
  });

  const checkout = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fulfilmentByStore,
          deliveryAddress: deliveryAddress.trim(),
          batchWave: batchWave.trim(),
          paymentMethod,
          checkoutKey,
        }),
      });
      const body = await response.json().catch(() => ({})) as CheckoutResponse;
      if (!response.ok) throw new Error(body.error ?? "Checkout did not complete.");
      return body;
    },
    onSuccess: (body) => {
      void queryClient.invalidateQueries({ queryKey: ["customer-orders"] });
      if (body.checkout.status === "paid") {
        void queryClient.invalidateQueries({ queryKey: CART_QUERY_KEY });
        setLocation("/orders");
        return;
      }
      if (body.paymentMethod === "pay_on_delivery") {
        void queryClient.invalidateQueries({ queryKey: CART_QUERY_KEY });
        setLocation("/orders");
        return;
      }
      setPendingCheckout(body.checkout);
      initialize.mutate(body.checkout.id);
    },
  });

  if (!isLoaded || (isSignedIn && cart.isLoading)) {
    return (
      <main className="shell pt-10" role="status" aria-label="Loading checkout">
        <Bone className="h-12 w-48" />
        <Bone className="mt-8 h-96 rounded-3xl" />
      </main>
    );
  }
  if (!isSignedIn) {
    return <EmptyState heading="h1" title="Sign in to checkout" body="Sign in to save your order and pay securely." action={<Link href="/sign-in" className={btn.primary}>Sign in</Link>} />;
  }
  if (cart.isError) return <ErrorState title="Your cart did not load" onRetry={() => void cart.refetch()} />;

  const data = cart.data;
  if (!data || !data.items.length) {
    return <EmptyState heading="h1" title="Your cart is empty" body="Add a meal before heading to checkout." action={<Link href="/explore" className={btn.primary}>Explore food</Link>} />;
  }

  const getMethod = (storeId: number, offersCollection: boolean): "collection" | "delivery" =>
    fulfilmentByStore[storeId] ?? (offersCollection ? "collection" : "delivery");
  const anyDelivery = data.vendors.some((vendor) => getMethod(vendor.storeId, vendor.offersCollection) === "delivery");
  const deliveryFeeTotal = data.vendors.reduce(
    (sum, vendor) => sum + (getMethod(vendor.storeId, vendor.offersCollection) === "delivery" ? vendor.deliveryFeeCents : 0),
    0,
  );
  const grandTotal = data.subtotalCents + deliveryFeeTotal;
  const hasUnavailable = data.items.some((item) => !item.isAvailable);
  const busy = checkout.isPending || initialize.isPending;
  const actionError = checkout.error ?? initialize.error;
  const canSubmit = !busy && !hasUnavailable && (!anyDelivery || deliveryAddress.trim().length >= 5);

  const submit = () => {
    if (!canSubmit) return;
    if (pendingCheckout) initialize.mutate(pendingCheckout.id);
    else checkout.mutate();
  };

  return (
    <main className="shell max-w-3xl pb-16 pt-8 md:pt-12">
      <Link href="/cart" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted-foreground transition-colors hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to cart
      </Link>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Campus delivery</p>
          <h1 className="mt-2 font-display text-4xl font-extrabold tracking-tight md:text-5xl">Checkout</h1>
        </div>
        <p className="text-sm font-semibold text-muted-foreground">{data.itemCount} item(s)</p>
      </div>

      {actionError ? <p role="alert" className="mt-6 rounded-2xl bg-destructive/10 px-4 py-3 text-sm font-semibold text-destructive">{errorMessage(actionError, "Checkout did not complete.")}</p> : null}

      <section className="mt-8" aria-labelledby="kitchens-title">
        <h2 id="kitchens-title" className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">Your kitchens</h2>
        <div className="mt-3 space-y-3">
          {data.vendors.map((vendor) => (
            <div key={vendor.storeId} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
              <div>
                <p className="font-bold">{vendor.storeName}</p>
                <p className="mt-1 text-sm text-muted-foreground">{formatRand(vendor.subtotalCents)}</p>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label={`Fulfilment for ${vendor.storeName}`}>
                {vendor.offersCollection ? (
                  <button type="button" onClick={() => setFulfilmentByStore((current) => ({ ...current, [vendor.storeId]: "collection" }))} className={`min-h-10 rounded-full border px-4 text-sm font-semibold transition-colors ${getMethod(vendor.storeId, vendor.offersCollection) === "collection" ? "border-ink bg-ink text-background" : "border-input bg-background hover:bg-secondary"}`}>Collection</button>
                ) : null}
                {vendor.offersDelivery ? (
                  <button type="button" onClick={() => setFulfilmentByStore((current) => ({ ...current, [vendor.storeId]: "delivery" }))} className={`min-h-10 rounded-full border px-4 text-sm font-semibold transition-colors ${getMethod(vendor.storeId, vendor.offersCollection) === "delivery" ? "border-ink bg-ink text-background" : "border-input bg-background hover:bg-secondary"}`}>Delivery</button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </section>

      {anyDelivery ? (
        <>
          <section className="mt-8" aria-labelledby="drop-zone-title">
            <h2 id="drop-zone-title" className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground"><MapPin className="size-4" /> Campus drop zone</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {DROP_ZONES.map((zone) => (
                <button key={zone.name} type="button" onClick={() => setDeliveryAddress(zone.name)} aria-pressed={deliveryAddress === zone.name} className={`rounded-2xl border-2 p-4 text-left transition-colors ${deliveryAddress === zone.name ? "border-ink bg-ink text-background" : "border-border bg-card hover:border-ink"}`}>
                  <span className="flex items-center gap-2 font-bold"><MapPin className="size-4" />{zone.name}</span>
                  <span className={`mt-1 block text-xs ${deliveryAddress === zone.name ? "text-background/75" : "text-muted-foreground"}`}>{zone.detail}</span>
                </button>
              ))}
            </div>
            <label className="mt-3 block">
              <span className="mb-1 block text-sm font-semibold">Or enter a delivery address</span>
              <input value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} minLength={5} maxLength={300} placeholder="Street address, building, or campus drop zone" className="min-h-12 w-full rounded-2xl border border-input bg-card px-4" data-testid="input-delivery-address" />
            </label>
          </section>

          <section className="mt-8" aria-labelledby="batch-wave-title">
            <h2 id="batch-wave-title" className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground"><Clock className="size-4" /> Batch wave</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {BATCH_WAVES.map((wave) => (
                <button key={wave.name} type="button" onClick={() => setBatchWave(wave.name)} aria-pressed={batchWave === wave.name} className={`rounded-2xl border-2 p-4 text-left transition-colors ${batchWave === wave.name ? "border-ink bg-ink text-background" : "border-border bg-card hover:border-ink"}`}>
                  <span className="font-bold">{wave.name}</span>
                  <span className={`mt-1 block text-xs ${batchWave === wave.name ? "text-background/75" : "text-muted-foreground"}`}>{wave.detail}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      ) : null}

      <section className="mt-8 rounded-3xl border border-border bg-card p-5" aria-labelledby="summary-title">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <h2 id="summary-title" className="font-display text-xl font-extrabold">Order summary</h2>
          <span className="text-sm text-muted-foreground">{data.itemCount} item(s)</span>
        </div>
        <ul className="divide-y divide-border">
          {data.items.map((item) => (
            <li key={item.id} className="flex justify-between gap-4 py-3 text-sm">
              <span><strong>{item.quantity}×</strong> {item.productName}</span>
              <span className="shrink-0 font-semibold tabular-nums">{formatRand(item.lineTotalCents)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-2 space-y-2 border-t border-border pt-4 text-sm">
          <div className="flex justify-between"><dt className="text-muted-foreground">Food subtotal</dt><dd className="font-semibold tabular-nums">{formatRand(data.subtotalCents)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Campus drop fee (flat)</dt><dd className="font-semibold tabular-nums">{formatRand(deliveryFeeTotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Menu markup</dt><dd className="font-semibold tabular-nums">R0</dd></div>
          <div className="flex justify-between border-t border-border pt-3 text-base font-extrabold"><dt>Total due</dt><dd className="tabular-nums">{formatRand(grandTotal)}</dd></div>
        </dl>
      </section>

      <section className="mt-8" aria-labelledby="payment-title">
        <div className="flex items-center justify-between gap-3">
          <h2 id="payment-title" className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">Payment method</h2>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground"><ShieldCheck className="size-4" /> Secured by Paystack</span>
        </div>
        <div className="mt-3 space-y-3" role="radiogroup" aria-label="Payment method">
          <button type="button" role="radio" aria-checked={paymentMethod === "online"} disabled={!!pendingCheckout} onClick={() => setPaymentMethod("online")} className={`flex w-full items-center gap-4 rounded-2xl border-2 p-4 text-left transition-colors disabled:opacity-60 ${paymentMethod === "online" ? "border-ink bg-card" : "border-border bg-card hover:border-ink"}`}>
            <CreditCard className="size-6 shrink-0" />
            <span className="flex-1"><span className="block font-bold">Paystack Card</span><span className="mt-1 block text-xs text-muted-foreground">Visa, Mastercard, Verve · Instant</span></span>
            <span className={`size-5 rounded-full border-2 ${paymentMethod === "online" ? "border-ink bg-ink" : "border-input"}`} aria-hidden="true" />
          </button>
          <button type="button" role="radio" aria-checked={paymentMethod === "pay_on_delivery"} disabled={!!pendingCheckout} onClick={() => setPaymentMethod("pay_on_delivery")} className={`flex w-full items-center gap-4 rounded-2xl border-2 p-4 text-left transition-colors disabled:opacity-60 ${paymentMethod === "pay_on_delivery" ? "border-ink bg-card" : "border-border bg-card hover:border-ink"}`}>
            <MapPin className="size-6 shrink-0" />
            <span className="flex-1"><span className="block font-bold">Pay on delivery</span><span className="mt-1 block text-xs text-muted-foreground">Send the order now; pay when it arrives or is collected</span></span>
            <span className={`size-5 rounded-full border-2 ${paymentMethod === "pay_on_delivery" ? "border-ink bg-ink" : "border-input"}`} aria-hidden="true" />
          </button>
        </div>
      </section>

      <button type="button" onClick={submit} disabled={!canSubmit} className={`${btn.primary} mt-8 w-full`} data-testid="button-paystack-checkout">
        {busy ? "Opening secure checkout..." : pendingCheckout ? "Retry Paystack payment" : paymentMethod === "online" ? `Pay ${formatRand(grandTotal)} with Paystack` : `Place order · ${formatRand(grandTotal)} due on delivery`}
      </button>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        {paymentMethod === "online" ? "Your order is released to the kitchen after Paystack confirms payment." : "Pay-on-delivery orders are sent to the kitchen immediately."}
      </p>
    </main>
  );
}
