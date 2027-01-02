import type { OrderRecord as ApiOrderRecord, PaymentMethod as ApiPaymentMethod } from "@workspace/api-client-react";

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

export type PaymentMethod = ApiPaymentMethod;
export type OrderRecord = ApiOrderRecord;

export function orderStatusLabel(status: string): string {
  return status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
