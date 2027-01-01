export type OrderItemModifier = {
  id: number;
  groupName: string;
  optionName: string;
  priceDeltaCents: number;
};

export type OrderItem = {
  id: number;
  productId: number | null;
  productName: string;
  unitPriceCents: number;
  extrasCents: number;
  quantity: number;
  lineTotalCents: number;
  instructions: string | null;
  modifiers: OrderItemModifier[];
};

export type OrderHistoryEntry = {
  id: number;
  status: string;
  note: string | null;
  createdAt: string;
};

export type PaymentMethod = "online" | "pay_on_delivery";

export type OrderRecord = {
  id: number;
  orderNumber: string;
  checkoutId: number;
  paymentMethod: PaymentMethod;
  batchWave: string | null;
  pickupPin: string | null;
  runnerName: string | null;
  runnerPhone: string | null;
  storeId: number;
  storeName: string;
  storeSlug: string;
  status: string;
  fulfilmentMethod: "collection" | "delivery";
  deliveryAddress: string | null;
  deliveryInstructions: string | null;
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  createdAt: string;
  items: OrderItem[];
  history: OrderHistoryEntry[];
  allowedNextStatuses: string[];
};

export function orderStatusLabel(status: string): string {
  return status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
