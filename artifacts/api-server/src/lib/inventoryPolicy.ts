export type InventoryLine = {
  productId: number;
  quantity: number;
};

export type InventoryProduct = {
  id: number;
  name: string;
  stockQuantity: number | null;
};

export type InventoryReservationAdapter = {
  lockProduct(productId: number): Promise<InventoryProduct | null>;
  decrementIfAvailable(productId: number, quantity: number): Promise<boolean>;
};

export class InventoryReservationError extends Error {
  constructor(
    message: string,
    readonly productId: number,
    readonly requestedQuantity: number,
    readonly availableQuantity: number | null,
  ) {
    super(message);
    this.name = "InventoryReservationError";
  }
}

export function aggregateInventoryDemand(lines: readonly InventoryLine[]): InventoryLine[] {
  const demand = new Map<number, number>();
  for (const line of lines) {
    if (!Number.isSafeInteger(line.productId) || line.productId < 1
      || !Number.isSafeInteger(line.quantity) || line.quantity < 1) {
      throw new Error("Cart inventory lines must use positive integer IDs and quantities");
    }
    demand.set(line.productId, (demand.get(line.productId) ?? 0) + line.quantity);
  }
  return [...demand.entries()]
    .map(([productId, quantity]) => ({ productId, quantity }))
    .sort((a, b) => a.productId - b.productId);
}

/** Locks products in a stable order and reserves finite stock once per product. */
export async function reserveCartInventory(
  lines: readonly InventoryLine[],
  adapter: InventoryReservationAdapter,
): Promise<void> {
  for (const { productId, quantity } of aggregateInventoryDemand(lines)) {
    const product = await adapter.lockProduct(productId);
    if (!product) {
      throw new InventoryReservationError(
        "A dish in the cart is no longer available",
        productId,
        quantity,
        null,
      );
    }
    if (product.stockQuantity === null) continue;
    if (!Number.isSafeInteger(product.stockQuantity) || product.stockQuantity < 0) {
      throw new Error("Stored inventory quantity is invalid");
    }
    if (product.stockQuantity < quantity) {
      throw new InventoryReservationError(
        product.stockQuantity === 0
          ? `"${product.name}" is out of stock`
          : `Only ${product.stockQuantity} of "${product.name}" left in stock`,
        productId,
        quantity,
        product.stockQuantity,
      );
    }
    if (!await adapter.decrementIfAvailable(productId, quantity)) {
      throw new InventoryReservationError(
        `Inventory changed while reserving "${product.name}". Retry checkout.`,
        productId,
        quantity,
        product.stockQuantity,
      );
    }
  }
}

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
