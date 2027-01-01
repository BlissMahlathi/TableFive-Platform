export type StockRestorationReason = "vendor_cancellation" | "payment_failure" | "refund";

export function shouldRestoreStock(
  orderStatus: string,
  reason: StockRestorationReason,
): boolean {
  if (orderStatus === "cancelled" || orderStatus === "refunded") return false;
  if (reason === "refund") {
    return orderStatus !== "delivered" && orderStatus !== "completed";
  }
  return true;
}

export type StockRefundResolution =
  | { kind: "none" }
  | { kind: "full" }
  | { kind: "partial"; itemQuantities: Record<number, number> }
  | { kind: "ambiguous" };

export function shouldRestoreRefundStock(input: {
  orderStatus: string;
  refundResolution: StockRefundResolution;
}): boolean {
  if (input.orderStatus === "cancelled"
    || input.orderStatus === "refunded"
    || input.orderStatus === "delivered"
    || input.orderStatus === "completed") return false;
  return input.refundResolution.kind === "full";
}
