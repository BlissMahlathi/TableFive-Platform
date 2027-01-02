import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { errorMessage, formatDate, formatRand } from "@/lib/format";
import { orderStatusLabel } from "@/lib/orders";
import {
  getListVendorOrdersQueryKey,
  getListCustomerOrdersQueryKey,
  getGetCustomerOrderQueryKey,
  useListVendorOrders,
  useConfirmVendorDirectTransfer,
  useUpdateVendorOrderStatus,
} from "@workspace/api-client-react";

export function VendorOrdersPanel() {
  const queryClient = useQueryClient();
  const [runnerDetails, setRunnerDetails] = useState<Record<number, { name: string; phone: string }>>({});
  const [confirmAcknowledged, setConfirmAcknowledged] = useState<Record<number, boolean>>({});
  const [cancelAcknowledged, setCancelAcknowledged] = useState<Record<number, boolean>>({});
  const [cancelReasons, setCancelReasons] = useState<Record<number, string>>({});
  const orders = useListVendorOrders({ query: { queryKey: getListVendorOrdersQueryKey() } });
  const updateStatus = useUpdateVendorOrderStatus();
  const confirmTransfer = useConfirmVendorDirectTransfer();
  const refreshOrders = (orderId: number) => {
    void queryClient.invalidateQueries({ queryKey: getListVendorOrdersQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getListCustomerOrdersQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetCustomerOrderQueryKey(orderId) });
  };

  if (orders.isLoading) return <Bone className="h-48 rounded-2xl" />;
  if (orders.isError) return <ErrorState title="Your orders did not load" onRetry={() => void orders.refetch()} />;
  if (!orders.data?.length) {
    return <EmptyState title="No orders for your store yet" body="New vendor orders will appear here with their payment and fulfilment status." />;
  }

  return (
    <div className="space-y-4">
      {updateStatus.isError ? (
        <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">
          {errorMessage(updateStatus.error, "Could not update order status.")}
        </p>
      ) : null}
      {confirmTransfer.isError ? <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">{errorMessage(confirmTransfer.error, "Transfer receipt could not be confirmed.")}</p> : null}
      {orders.data.map((order) => (
        <article key={order.id} className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">{order.orderNumber} · {formatDate(order.createdAt, true)}</p>
              <p className="text-sm capitalize text-muted-foreground">
                {order.fulfilmentMethod}{order.deliveryAddress ? ` · ${order.deliveryAddress}` : ""}
              </p>
              <p className="mt-1 text-xs font-semibold text-muted-foreground">
                {order.paymentMethod === "pay_on_delivery" ? "Pay on delivery" : order.paymentMethod === "bank_transfer" ? "Direct bank transfer" : "Online payment"}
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
          {order.paymentMethod === "bank_transfer" && order.bankTransfer ? <section className="mt-4 rounded-2xl border border-border bg-secondary/40 p-4" aria-label={`Transfer status for ${order.orderNumber}`} data-testid={`status-transfer-${order.id}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Customer transfer</p><p className="mt-1 break-all font-mono font-bold">{order.bankTransfer.reference}</p></div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${order.bankTransfer.status === "confirmed" ? "bg-primary/10 text-primary" : "bg-saffron/40"}`}>{order.bankTransfer.status}</span>
            </div>
            <p className="mt-2 font-display text-xl font-extrabold tabular-nums">{formatRand(order.bankTransfer.amountCents)}</p>
            {order.bankTransfer.status === "pending" ? <div className="mt-4 space-y-3 border-t border-border pt-4">
              <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={confirmAcknowledged[order.id] ?? false} onChange={(event) => setConfirmAcknowledged((current) => ({ ...current, [order.id]: event.target.checked }))} className="mt-1 size-4 accent-primary" data-testid={`check-transfer-received-${order.id}`} /><span>I have checked our bank account and confirm the funds were actually received.</span></label>
              <button type="button" disabled={!confirmAcknowledged[order.id] || confirmTransfer.isPending} onClick={() => confirmTransfer.mutate({ orderId: order.id }, { onSuccess: () => refreshOrders(order.id) })} className={btn.primary} data-testid={`button-confirm-transfer-${order.id}`}>{confirmTransfer.isPending ? "Confirming…" : "Confirm funds received"}</button>
              <div className="rounded-xl border border-border bg-card p-3">
                <p className="text-sm font-bold">Cancel unpaid transfer</p>
                <label className="mt-2 flex items-start gap-3 text-sm"><input type="checkbox" checked={cancelAcknowledged[order.id] ?? false} onChange={(event) => setCancelAcknowledged((current) => ({ ...current, [order.id]: event.target.checked }))} className="mt-1 size-4 accent-primary" data-testid={`check-no-transfer-${order.id}`} /><span>I confirm no funds were received for this order.</span></label>
                <label className="mt-3 block text-sm font-semibold">Cancellation reason<textarea minLength={8} maxLength={500} rows={2} value={cancelReasons[order.id] ?? ""} onChange={(event) => setCancelReasons((current) => ({ ...current, [order.id]: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2 font-normal" placeholder="At least 8 characters" data-testid={`input-cancel-transfer-reason-${order.id}`} /></label>
                <button type="button" disabled={!cancelAcknowledged[order.id] || (cancelReasons[order.id] ?? "").trim().length < 8 || updateStatus.isPending} onClick={() => updateStatus.mutate({ orderId: order.id, data: { status: "cancelled", confirmNoTransferReceived: true, note: cancelReasons[order.id]!.trim() } }, { onSuccess: () => refreshOrders(order.id) })} className={`${btn.outline} mt-3`} data-testid={`button-cancel-transfer-${order.id}`}>{updateStatus.isPending ? "Cancelling…" : "Cancel unpaid order"}</button>
              </div>
            </div> : order.bankTransfer.status === "confirmed" ? <p className="mt-3 text-sm text-muted-foreground">Funds were manually attested as received. This transfer cannot be cancelled here.</p>
              : <p className="mt-3 text-sm text-muted-foreground">This transfer was cancelled. No bank account details are shown in vendor order lists.</p>}
            <p className="mt-3 text-xs text-muted-foreground">Confirmation records your manual attestation; it is not verified by TableFive or a payment provider.</p>
          </section> : null}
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
              {order.allowedNextStatuses.filter((next) => next !== "cancelled").map((next) => (
                <button
                  key={next}
                  type="button"
                  disabled={updateStatus.isPending}
                  onClick={() => updateStatus.mutate({
                    orderId: order.id,
                    data: {
                      status: next as "received" | "accepted" | "preparing" | "ready_for_collection" | "awaiting_delivery" | "out_for_delivery" | "delivered" | "completed" | "cancelled",
                      runnerName: runnerDetails[order.id]?.name,
                      runnerPhone: runnerDetails[order.id]?.phone,
                    },
                  }, { onSuccess: () => refreshOrders(order.id) })}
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
