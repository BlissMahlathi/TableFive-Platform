import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Clock, MapPin, ShieldCheck, Landmark, Copy, CheckCircle2 } from "lucide-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { useSession, useTitle } from "@/hooks/use-session";
import { CART_QUERY_KEY } from "@/lib/cart";
import { errorMessage, formatRand } from "@/lib/format";
import {
  getGetCartQueryKey,
  getListCustomerOrdersQueryKey,
  useCreateCheckout,
  useGetCart,
} from "@workspace/api-client-react";
import type { OrderRecord } from "@workspace/api-client-react";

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

function TransferOrderConfirmation({ orders }: { orders: OrderRecord[] }) {
  return (
    <main className="shell max-w-3xl pb-16 pt-8 md:pt-12">
      <div className="rounded-[2rem] border border-leaf/30 bg-card p-5 md:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-1 size-7 shrink-0 text-leaf" aria-hidden="true" />
          <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-leaf">Order placed</p><h1 className="mt-1 font-display text-3xl font-extrabold">Pay each kitchen directly</h1><p className="mt-2 text-sm text-muted-foreground">Use the exact reference and amount shown for each vendor. Your order stays pending until the vendor manually confirms receipt.</p></div>
        </div>
        <div className="mt-6 space-y-4">
          {orders.map((order) => (
            <article key={order.id} className="rounded-2xl border border-border bg-background p-4">
              <div className="flex flex-wrap justify-between gap-2"><h2 className="font-bold">{order.storeName}</h2><span className="rounded-full bg-saffron/30 px-3 py-1 text-xs font-semibold capitalize">{order.bankTransfer?.status ?? "pending"}</span></div>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Exact transfer reference</p>
              <p className="mt-1 break-all font-mono text-lg font-bold">{order.bankTransfer?.reference ?? "Available in order details"}</p>
              <p className="mt-2 font-display text-2xl font-extrabold tabular-nums">{formatRand(order.bankTransfer?.amountCents ?? order.totalCents)}</p>
              {order.bankTransfer?.status === "pending" && order.bankTransfer.instructions ? <dl className="mt-4 grid gap-2 rounded-xl bg-secondary/50 p-3 text-sm sm:grid-cols-2">
                <div><dt className="text-muted-foreground">Bank</dt><dd className="font-semibold">{order.bankTransfer.instructions.bankName}</dd></div>
                <div><dt className="text-muted-foreground">Account holder</dt><dd className="font-semibold">{order.bankTransfer.instructions.accountHolderName}</dd></div>
                <div><dt className="text-muted-foreground">Account number</dt><dd className="font-mono font-semibold">{order.bankTransfer.instructions.accountNumber}</dd></div>
                <div><dt className="text-muted-foreground">Account type</dt><dd className="font-semibold capitalize">{order.bankTransfer.instructions.accountType}</dd></div>
                {order.bankTransfer.instructions.branchCode ? <div><dt className="text-muted-foreground">Branch code</dt><dd className="font-mono font-semibold">{order.bankTransfer.instructions.branchCode}</dd></div> : null}
              </dl> : <p className="mt-3 text-sm text-muted-foreground">Transfer instructions are available on your order detail.</p>}
              <Link href={`/orders/${order.id}`} className="mt-4 inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline underline-offset-4">Open order details <Copy className="size-4" /></Link>
            </article>
          ))}
        </div>
        <Link href="/orders" className={`${btn.primary} mt-6 w-full`}>View all orders</Link>
      </div>
    </main>
  );
}

export default function CheckoutPage() {
  useTitle("Checkout");
  const queryClient = useQueryClient();
  const { isLoaded, isSignedIn } = useSession();
  const cart = useGetCart({
    query: { enabled: isLoaded && isSignedIn, queryKey: getGetCartQueryKey() },
  });
  const [fulfilmentByStore, setFulfilmentByStore] = useState<Record<number, "collection" | "delivery">>({});
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [batchWave, setBatchWave] = useState(BATCH_WAVES[0]!.name);
  const [placedOrders, setPlacedOrders] = useState<OrderRecord[] | null>(null);
  const [checkoutKey] = useState(() => crypto.randomUUID());
  const checkout = useCreateCheckout();

  if (!isLoaded || (isSignedIn && cart.isLoading)) {
    return (
      <main className="shell pt-10" role="status" aria-label="Loading checkout">
        <Bone className="h-12 w-48" />
        <Bone className="mt-8 h-96 rounded-3xl" />
      </main>
    );
  }
  if (!isSignedIn) {
    return <EmptyState heading="h1" title="Sign in to checkout" body="Sign in to place your order and keep track of each vendor transfer." action={<Link href="/sign-in" className={btn.primary}>Sign in</Link>} />;
  }
  if (cart.isError) return <ErrorState title="Your cart did not load" onRetry={() => void cart.refetch()} />;
  if (placedOrders) return <TransferOrderConfirmation orders={placedOrders} />;

  const data = cart.data;
  if (!data || !data.items.length) {
    return <EmptyState heading="h1" title="Your cart is empty" body="Add a meal before heading to checkout." action={<Link href="/explore" className={btn.primary}>Explore food</Link>} />;
  }

  const transferReady = data.directTransferEnabled && data.vendors.every((vendor) => vendor.directTransferReady);
  const getMethod = (storeId: number, offersCollection: boolean): "collection" | "delivery" =>
    fulfilmentByStore[storeId] ?? (offersCollection ? "collection" : "delivery");
  const canUseDelivery = data.directTransferDeliveryEnabled;
  const missingCollection = !canUseDelivery && data.vendors.some((vendor) => !vendor.offersCollection);
  const getAllowedMethod = (storeId: number, offersCollection: boolean): "collection" | "delivery" =>
    !canUseDelivery ? "collection" : getMethod(storeId, offersCollection);
  const anyDelivery = canUseDelivery && data.vendors.some((vendor) => getAllowedMethod(vendor.storeId, vendor.offersCollection) === "delivery");
  const deliveryFeeTotal = data.vendors.reduce(
    (sum, vendor) => sum + (getAllowedMethod(vendor.storeId, vendor.offersCollection) === "delivery" ? vendor.deliveryFeeCents : 0),
    0,
  );
  const grandTotal = data.subtotalCents + deliveryFeeTotal;
  const hasUnavailable = data.items.some((item) => !item.isAvailable);
  const busy = checkout.isPending;
  const actionError = checkout.error;
  const canSubmit = !busy && transferReady && !missingCollection && !hasUnavailable && (!anyDelivery || deliveryAddress.trim().length >= 5);

  const submit = () => {
    if (!canSubmit) return;
    checkout.mutate({
      data: {
        fulfilmentByStore: Object.fromEntries(data.vendors.map((vendor) => [vendor.storeId, getAllowedMethod(vendor.storeId, vendor.offersCollection)])),
        ...(anyDelivery ? { deliveryAddress: deliveryAddress.trim(), batchWave: batchWave.trim() } : {}),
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
                  {vendor.offersDelivery && canUseDelivery ? (
                  <button type="button" onClick={() => setFulfilmentByStore((current) => ({ ...current, [vendor.storeId]: "delivery" }))} className={`min-h-10 rounded-full border px-4 text-sm font-semibold transition-colors ${getAllowedMethod(vendor.storeId, vendor.offersCollection) === "delivery" ? "border-ink bg-ink text-background" : "border-input bg-background hover:bg-secondary"}`}>Delivery</button>
                ) : null}
              </div>
              {!canUseDelivery ? <p className="w-full text-xs text-muted-foreground">Bank-transfer orders currently support collection only.</p> : null}
              {!canUseDelivery && !vendor.offersCollection ? <p className="w-full text-xs font-semibold text-destructive">This vendor does not currently offer collection, so bank-transfer checkout cannot continue.</p> : null}
            </div>
          ))}
        </div>
      </section>

      {anyDelivery ? (
        <>
          <p className="mt-4 rounded-xl bg-secondary/50 p-3 text-sm text-muted-foreground">Delivery is available only where the vendor has configured a supported delivery policy. The marketplace checks each vendor's policy when you place the order.</p>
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
          <div className="flex justify-between"><dt className="text-muted-foreground">Vendor delivery fee</dt><dd className="font-semibold tabular-nums">{formatRand(deliveryFeeTotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">TableFive commission</dt><dd className="font-semibold tabular-nums">R0</dd></div>
          <div className="flex justify-between border-t border-border pt-3 text-base font-extrabold"><dt>Total due</dt><dd className="tabular-nums">{formatRand(grandTotal)}</dd></div>
        </dl>
      </section>

      <section className="mt-8" aria-labelledby="payment-title">
        <div className="flex items-center justify-between gap-3">
          <h2 id="payment-title" className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">Payment method</h2>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground"><ShieldCheck className="size-4" /> Manual vendor transfer</span>
        </div>
        <div className="mt-3 flex items-start gap-4 rounded-2xl border-2 border-ink bg-card p-4">
          <Landmark className="size-6 shrink-0" aria-hidden="true" />
          <div><p className="font-bold">Bank transfer to each vendor</p><p className="mt-1 text-sm text-muted-foreground">Each kitchen has its own reference and amount. Paystack online checkout is paused. Bank transfers are confirmed manually by vendors, not by a payment provider.</p></div>
        </div>
        {!data.directTransferEnabled ? <p className="mt-3 rounded-xl bg-secondary/60 p-4 text-sm text-muted-foreground">Bank-transfer checkout is currently disabled by the marketplace.</p>
          : !transferReady ? <div className="mt-3 rounded-xl bg-secondary/60 p-4 text-sm text-muted-foreground"><p className="font-semibold text-foreground">A vendor account still needs approval.</p><ul className="mt-2 space-y-1">{data.vendors.filter((vendor) => !vendor.directTransferReady).map((vendor) => <li key={vendor.storeId}>{vendor.storeName}: {vendor.directTransferStatus.replaceAll("_", " ")}</li>)}</ul></div> : null}
      </section>

      <button type="button" onClick={submit} disabled={!canSubmit} className={`${btn.primary} mt-8 w-full`} data-testid="button-bank-transfer-checkout">
        {busy ? "Placing your order…" : `Place order · ${formatRand(grandTotal)}`}
      </button>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        You will receive a separate payment reference for every vendor in your cart.
      </p>
    </main>
  );
}
