import { sql } from "drizzle-orm";
import { check, doublePrecision, index, integer, jsonb, pgEnum, pgTable, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { productsTable, storesTable } from "./catalog";
import { storeDeliveryRuleVersionsTable, storeDeliveryWindowsTable } from "./delivery-rules";
import { financialPolicyVersionsTable } from "./financial-policy";
import { usersTable } from "./users";

export const orderStatusEnum = pgEnum("order_status", [
  "pending_payment",
  "payment_confirmed",
  "received",
  "accepted",
  "preparing",
  "ready_for_collection",
  "awaiting_delivery",
  "out_for_delivery",
  "delivered",
  "completed",
  "cancelled",
  "refunded",
]);

export const fulfilmentMethodEnum = pgEnum("fulfilment_method", ["collection", "delivery"]);

export const paymentMethodEnum = pgEnum("payment_method", ["online", "pay_on_delivery", "bank_transfer"]);

export const checkoutStatusEnum = pgEnum("checkout_status", ["pending", "paid", "cancelled"]);

export const paymentStatusEnum = pgEnum("payment_status", ["pending", "succeeded", "failed", "refunded"]);

export const checkoutsTable = pgTable("checkouts", {
  id: serial("id").primaryKey(),
  reference: text("reference").notNull().unique(),
  customerUserId: uuid("customer_user_id").notNull().references(() => usersTable.id),
  paymentMethod: paymentMethodEnum("payment_method").notNull().default("online"),
  subtotalCents: integer("subtotal_cents").notNull(),
  deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull(),
  currency: text("currency").notNull().default("ZAR"),
  status: checkoutStatusEnum("status").notNull().default("pending"),
  paymentProvider: text("payment_provider").notNull().default("paystack"),
  // New checkouts snapshot the administrator-approved commission policy.
  // Nullable for historical rows that predate the financial policy rollout.
  financialPolicyVersionId: integer("financial_policy_version_id")
    .references(() => financialPolicyVersionsTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("checkouts_customer_idx").on(t.customerUserId),
  check("checkouts_amounts_check", sql`${t.subtotalCents} >= 0 AND ${t.deliveryFeeCents} >= 0 AND ${t.totalCents} >= 0`),
]);

export const ordersTable = pgTable("orders", {
  id: serial("id").primaryKey(),
  orderNumber: text("order_number").notNull().unique(),
  checkoutId: integer("checkout_id").notNull().references(() => checkoutsTable.id, { onDelete: "cascade" }),
  storeId: integer("store_id").notNull().references(() => storesTable.id),
  customerUserId: uuid("customer_user_id").notNull().references(() => usersTable.id),
  paymentMethod: paymentMethodEnum("payment_method").notNull().default("online"),
  status: orderStatusEnum("status").notNull().default("pending_payment"),
  fulfilmentMethod: fulfilmentMethodEnum("fulfilment_method").notNull(),
  deliveryAddress: text("delivery_address"),
  deliveryLatitude: doublePrecision("delivery_latitude"),
  deliveryLongitude: doublePrecision("delivery_longitude"),
  deliveryInstructions: text("delivery_instructions"),
  batchWave: text("batch_wave"),
  pickupPin: text("pickup_pin"),
  runnerName: text("runner_name"),
  runnerPhone: text("runner_phone"),
  subtotalCents: integer("subtotal_cents").notNull(),
  // Applied policy values are immutable snapshots for this vendor order.
  commissionRateBps: integer("commission_rate_bps"),
  commissionCents: integer("commission_cents"),
  deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("orders_store_idx").on(t.storeId),
  index("orders_customer_idx").on(t.customerUserId),
  index("orders_checkout_idx").on(t.checkoutId),
  check("orders_commission_snapshot_check", sql`(${t.commissionRateBps} IS NULL AND ${t.commissionCents} IS NULL) OR (${t.commissionRateBps} BETWEEN 0 AND 10000 AND ${t.commissionCents} BETWEEN 0 AND ${t.subtotalCents})`),
  check("orders_amounts_check", sql`${t.subtotalCents} >= 0 AND ${t.deliveryFeeCents} >= 0 AND ${t.totalCents} >= 0`),
  check("orders_delivery_coordinates_check", sql`(${t.deliveryLatitude} IS NULL) = (${t.deliveryLongitude} IS NULL)
    AND (${t.fulfilmentMethod} = 'delivery' OR (${t.deliveryLatitude} IS NULL AND ${t.deliveryLongitude} IS NULL))
    AND (${t.deliveryLatitude} IS NULL OR (${t.deliveryLatitude} BETWEEN -90 AND 90 AND ${t.deliveryLongitude} BETWEEN -180 AND 180))`),
]);

export const orderItemsTable = pgTable("order_items", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => ordersTable.id, { onDelete: "cascade" }),
  productId: integer("product_id").references(() => productsTable.id, { onDelete: "set null" }),
  productName: text("product_name").notNull(),
  unitPriceCents: integer("unit_price_cents").notNull(),
  extrasCents: integer("extras_cents").notNull().default(0),
  quantity: integer("quantity").notNull(),
  lineTotalCents: integer("line_total_cents").notNull(),
  instructions: text("instructions"),
}, (t) => [
  index("order_items_order_idx").on(t.orderId),
  check("order_items_quantity_check", sql`${t.quantity} BETWEEN 1 AND 20`),
]);

export const orderItemModifiersTable = pgTable("order_item_modifiers", {
  id: serial("id").primaryKey(),
  orderItemId: integer("order_item_id").notNull().references(() => orderItemsTable.id, { onDelete: "cascade" }),
  groupName: text("group_name").notNull(),
  optionName: text("option_name").notNull(),
  priceDeltaCents: integer("price_delta_cents").notNull().default(0),
}, (t) => [index("order_item_modifiers_item_idx").on(t.orderItemId)]);

export const orderStatusHistoryTable = pgTable("order_status_history", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => ordersTable.id, { onDelete: "cascade" }),
  status: orderStatusEnum("status").notNull(),
  note: text("note"),
  actorUserId: uuid("actor_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("order_status_history_order_idx").on(t.orderId)]);

export const paymentsTable = pgTable("payments", {
  id: serial("id").primaryKey(),
  checkoutId: integer("checkout_id").notNull().references(() => checkoutsTable.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  providerReference: text("provider_reference").notNull().unique(),
  amountCents: integer("amount_cents").notNull(),
  currency: text("currency").notNull().default("ZAR"),
  status: paymentStatusEnum("status").notNull().default("pending"),
  eventMetadata: jsonb("event_metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("payments_checkout_idx").on(t.checkoutId)]);
