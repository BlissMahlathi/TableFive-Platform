import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bone, ErrorState } from "@/components/states";
import { errorMessage, formatDate, formatRand } from "@/lib/format";
import { orderStatusLabel, type OrderRecord } from "@/lib/orders";

async function fetchVendorOrders(): Promise<OrderRecord[]> {
  const response = await fetch("/api/vendor/orders");
  const body = await response.json().catch(() => ({})) as OrderRecord[] & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Orders did not load.");
  return body;
}

export function VendorOrdersPanel() {
  const queryClient = useQueryClient();
  const [runnerDetails, setRunnerDetails] = useState<Record<number, { name: string; phone: string }>>({});
  const orders = useQuery({ queryKey: ["vendor-orders"], queryFn: fetchVendorOrders });
  const updateStatus = useMutation({
    mutationFn: async ({ id, status, runnerName, runnerPhone }: { id: number; status: string; runnerName?: string; runnerPhone?: string }) => {
      const response = await fetch(`/api/vendor/orders/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, runnerName, runnerPhone }),
      });
      const body = await response.json().catch(() => ({})) as OrderRecord & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not update order status.");
      return body;
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["vendor-orders"] }),
  });

  if (orders.isLoading) return <Bone className="h-48 rounded-2xl" />;
  if (orders.isError) return <ErrorState title="Your orders did not load" onRetry={() => void orders.refetch()} />;
  if (!orders.data?.length) {
    return <p className="rounded-2xl border border-border bg-card p-6 text-muted-foreground">No orders for your store yet.</p>;
  }

  return (
    <div className="space-y-4">
      {updateStatus.isError ? (
        <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">
          {errorMessage(updateStatus.error, "Could not update order status.")}
        </p>
      ) : null}
      {orders.data.map((order) => (
        <article key={order.id} className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">{order.orderNumber} · {formatDate(order.createdAt, true)}</p>
              <p className="text-sm capitalize text-muted-foreground">
                {order.fulfilmentMethod}{order.deliveryAddress ? ` · ${order.deliveryAddress}` : ""}
              </p>
              <p className="mt-1 text-xs font-semibold text-muted-foreground">
                {order.paymentMethod === "pay_on_delivery" ? "Pay on delivery" : "Paystack online"}
                {order.pickupPin ? ` · PIN ${order.pickupPin}` : ""}
              </p>
            </div>
            <div className="text-right">
              <span className="inline-flex rounded-full bg-saffron/40 px-3 py-1 text-xs font-semibold">
                {orderStatusLabel(order.status)}
              </span>
              <p className="mt-1 font-display text-lg font-bold tabular-nums">{formatRand(order.totalCents)}</p>
            </div>
          </div>
          <ul className="mt-3 divide-y divide-border border-t border-border pt-2 text-sm">
            {order.items.map((item) => (
              <li key={item.id} className="py-1.5">
                <span className="font-semibold">{item.quantity}× {item.productName}</span>
                {item.modifiers.length ? (
                  <span className="text-muted-foreground"> ({item.modifiers.map((m) => m.optionName).join(", ")})</span>
                ) : null}
                {item.instructions ? <p className="text-xs italic text-muted-foreground">Note: {item.instructions}</p> : null}
              </li>
            ))}
          </ul>
          {order.allowedNextStatuses.includes("out_for_delivery") ? (
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <input
                aria-label={`Runner name for ${order.orderNumber}`}
                value={runnerDetails[order.id]?.name ?? ""}
                onChange={(event) => setRunnerDetails((current) => ({ ...current, [order.id]: { name: event.target.value, phone: current[order.id]?.phone ?? "" } }))}
                placeholder="Runner name"
                maxLength={80}
                className="min-h-10 rounded-xl border border-input bg-background px-3 text-sm"
              />
              <input
                aria-label={`Runner phone for ${order.orderNumber}`}
                value={runnerDetails[order.id]?.phone ?? ""}
                onChange={(event) => setRunnerDetails((current) => ({ ...current, [order.id]: { name: current[order.id]?.name ?? "", phone: event.target.value } }))}
                placeholder="+27..."
                className="min-h-10 rounded-xl border border-input bg-background px-3 text-sm"
              />
            </div>
          ) : null}
          {order.allowedNextStatuses.length ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {order.allowedNextStatuses.map((next) => (
                <button
                  key={next}
                  type="button"
                  disabled={updateStatus.isPending}
                  onClick={() => updateStatus.mutate({
                    id: order.id,
                    status: next,
                    runnerName: runnerDetails[order.id]?.name,
                    runnerPhone: runnerDetails[order.id]?.phone,
                  })}
                  className="min-h-9 rounded-full border border-input px-3 text-sm font-semibold hover:bg-secondary disabled:opacity-50"
                >
                  Mark {orderStatusLabel(next)}
                </button>
              ))}
            </div>
          ) : null}
        </article>
      ))}
    </div>
  );
}
