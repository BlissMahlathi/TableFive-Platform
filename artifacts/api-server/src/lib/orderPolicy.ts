export type OrderStatus =
  | "pending_payment"
  | "payment_confirmed"
  | "received"
  | "accepted"
  | "preparing"
  | "ready_for_collection"
  | "awaiting_delivery"
  | "out_for_delivery"
  | "delivered"
  | "completed"
  | "cancelled"
  | "refunded";

const VENDOR_TRANSITIONS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  payment_confirmed: ["received", "accepted", "cancelled"],
  received: ["accepted", "cancelled"],
  accepted: ["preparing", "cancelled"],
  preparing: ["ready_for_collection", "awaiting_delivery", "cancelled"],
  ready_for_collection: ["completed"],
  awaiting_delivery: ["out_for_delivery", "cancelled"],
  out_for_delivery: ["delivered"],
  delivered: ["completed"],
};

export function allowedVendorTransitions(
  current: OrderStatus,
  paymentMethod?: "online" | "pay_on_delivery" | "bank_transfer",
): OrderStatus[] {
  if (paymentMethod === "bank_transfer") {
    if (current === "pending_payment") return ["cancelled"];
    return (VENDOR_TRANSITIONS[current] ?? []).filter((status) => status !== "cancelled");
  }
  return VENDOR_TRANSITIONS[current] ?? [];
}

export function canVendorTransition(
  current: OrderStatus,
  next: OrderStatus,
  paymentMethod?: "online" | "pay_on_delivery" | "bank_transfer",
): boolean {
  return allowedVendorTransitions(current, paymentMethod).includes(next);
}

export function buildOrderTotals(
  vendorSubtotals: Array<{ subtotalCents: number; deliveryFeeCents: number; fulfilmentMethod: "collection" | "delivery" }>,
) {
  let subtotalCents = 0;
  let deliveryFeeCents = 0;
  for (const v of vendorSubtotals) {
    subtotalCents += v.subtotalCents;
    if (v.fulfilmentMethod === "delivery") {
      deliveryFeeCents += v.deliveryFeeCents;
    }
  }
  return {
    subtotalCents,
    deliveryFeeCents,
    totalCents: subtotalCents + deliveryFeeCents,
  };
}
