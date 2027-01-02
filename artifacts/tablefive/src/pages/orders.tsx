import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Star } from "lucide-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { useSession, useTitle } from "@/hooks/use-session";
import { errorMessage, formatDate, formatRand } from "@/lib/format";
import { orderStatusLabel } from "@/lib/orders";
import { RefundCaseList } from "@/components/refund-cases";
import { getListCustomerOrdersQueryKey, useListCustomerOrders } from "@workspace/api-client-react";

function ReviewForm({ orderId }: { orderId: number }) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [done, setDone] = useState(false);

  const submit = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/orders/${orderId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, comment: comment.trim() }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Review did not submit.");
    },
    onSuccess: () => setDone(true),
  });

  if (done) {
    return <p className="mt-4 border-t border-border pt-4 text-sm font-semibold text-primary">Thanks for reviewing this order!</p>;
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit.mutate();
  };

  return (
    <form onSubmit={onSubmit} className="mt-4 border-t border-border pt-4">
      <p className="text-sm font-semibold">Rate this order</p>
      <div className="mt-2 flex items-center gap-1" role="group" aria-label="Star rating">
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setRating(value)}
            aria-label={`${value} star${value === 1 ? "" : "s"}`}
            className="grid size-9 place-items-center rounded-full hover:bg-secondary"
          >
            <Star className={`size-5 ${value <= rating ? "fill-saffron text-saffron" : "text-muted-foreground"}`} />
          </button>
        ))}
      </div>
      <textarea
        maxLength={1000}
        rows={2}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Share a quick note about the food (optional)"
        className="mt-2 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"
      />
      {submit.isError ? <p className="mt-1 text-sm text-destructive" role="alert">{errorMessage(submit.error, "Review did not submit.")}</p> : null}
      <button type="submit" disabled={submit.isPending} className="mt-2 min-h-9 rounded-full bg-ink px-4 text-sm font-semibold text-background disabled:opacity-50">
        {submit.isPending ? "Sending..." : "Submit review"}
      </button>
    </form>
  );
}

export default function OrdersPage() {
  useTitle("Your orders");
  const { isLoaded, isSignedIn } = useSession();
  const orders = useListCustomerOrders({
    query: { queryKey: getListCustomerOrdersQueryKey(), enabled: isLoaded && isSignedIn },
  });

  if (!isLoaded || (isSignedIn && orders.isLoading)) {
    return (
      <main className="shell pt-10" role="status" aria-label="Loading orders">
        <Bone className="h-12 w-48" />
        <Bone className="mt-8 h-48 rounded-3xl" />
      </main>
    );
  }

  if (!isSignedIn) {
    return (
      <EmptyState
        heading="h1"
        title="Sign in to track your orders"
        body="View order history, status updates and item snapshots for every purchase."
        action={<Link href="/sign-in" className={btn.primary}>Sign in</Link>}
      />
    );
  }

  if (orders.isError) return <ErrorState title="Your orders did not load" onRetry={() => void orders.refetch()} />;

  if (!orders.data?.length) {
    return (
      <main className="shell pb-16 pt-10">
        <EmptyState heading="h1" title="No orders yet" body="When you place an order, each vendor's order and its status timeline will appear here." action={<Link href="/explore" className={btn.primary}>Explore food</Link>} />
        <RefundCaseList audience="customer" />
      </main>
    );
  }

  return (
    <main className="shell pb-16 pt-10 md:pt-14">
      <p className="font-semibold uppercase tracking-[0.12em] text-primary">Orders</p>
      <h1 className="mt-2 text-5xl font-extrabold leading-none tracking-tight md:text-6xl" data-testid="text-orders-heading">
        Your orders
      </h1>
      <div className="mt-10 space-y-6">
        {orders.data.map((order) => (
          <article key={order.id} className="rounded-3xl border-2 border-border bg-card p-5 md:p-7" data-testid={`order-${order.id}`}>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
              <div>
                <p className="text-sm font-semibold text-muted-foreground">{order.orderNumber} · {formatDate(order.createdAt, true)}</p>
                <h2 className="mt-1 font-display text-2xl font-extrabold">
                  <Link href={`/vendors/${order.storeSlug}`} className="hover:underline">{order.storeName}</Link>
                </h2>
                <p className="mt-1 text-sm capitalize text-muted-foreground">
                  {order.fulfilmentMethod}
                  {order.deliveryAddress ? ` · ${order.deliveryAddress}` : ""}
                </p>
                {order.paymentMethod === "bank_transfer" ? <p className="mt-2 inline-flex rounded-full bg-saffron/30 px-3 py-1 text-xs font-semibold capitalize" data-testid={`status-order-transfer-${order.id}`}>Bank transfer · {order.bankTransfer?.status ?? "pending"}</p> : null}
              </div>
              <div className="text-right">
                <span className="inline-flex rounded-full bg-saffron/40 px-3 py-1 text-sm font-semibold">
                  {orderStatusLabel(order.status)}
                </span>
                <p className="mt-2 font-display text-2xl font-extrabold tabular-nums">{formatRand(order.totalCents)}</p>
              </div>
            </div>

            <Link href={`/orders/${order.id}`} className="mt-4 inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-primary underline underline-offset-4" data-testid={`link-live-ticket-${order.id}`}>
              View live ticket <ArrowRight className="size-4" aria-hidden="true" />
            </Link>

            <ul className="divide-y divide-border">
              {order.items.map((item) => (
                <li key={item.id} className="py-3 text-sm">
                  <div className="flex items-baseline justify-between gap-4">
                    <p className="font-semibold">{item.quantity}× {item.productName}</p>
                    <p className="font-semibold tabular-nums">{formatRand(item.lineTotalCents)}</p>
                  </div>
                  {item.modifiers.length ? (
                    <p className="mt-0.5 text-muted-foreground">
                      {item.modifiers.map((m) => `${m.groupName}: ${m.optionName}`).join(" · ")}
                    </p>
                  ) : null}
                  {item.instructions ? <p className="mt-0.5 italic text-muted-foreground">Note: {item.instructions}</p> : null}
                </li>
              ))}
            </ul>

            {order.deliveryFeeCents > 0 ? (
              <p className="mt-2 flex justify-between border-t border-border pt-2 text-sm text-muted-foreground">
                <span>Delivery fee</span>
                <span className="tabular-nums">{formatRand(order.deliveryFeeCents)}</span>
              </p>
            ) : null}

            {order.history.length ? (
              <div className="mt-4 border-t border-border pt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Status timeline</p>
                <ol className="mt-2 space-y-1 text-sm">
                  {order.history.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap gap-x-2">
                      <span className="font-semibold">{orderStatusLabel(entry.status)}</span>
                      <span className="text-muted-foreground">{formatDate(entry.createdAt, true)}</span>
                      {entry.note ? <span className="text-muted-foreground">— {entry.note}</span> : null}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            {(order.status === "delivered" || order.status === "completed") ? (
              <ReviewForm orderId={order.id} />
            ) : null}
          </article>
        ))}
      </div>
      <RefundCaseList audience="customer" />
    </main>
  );
}
