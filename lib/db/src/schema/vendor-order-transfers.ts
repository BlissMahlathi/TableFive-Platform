import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { check, index, integer, pgEnum, pgTable, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { checkoutsTable, ordersTable } from "./orders";
import { storesTable } from "./catalog";
import { usersTable } from "./users";
import { vendorDirectTransferAccountsTable } from "./vendor-direct-transfer-accounts";

export const vendorOrderTransferStatusEnum = pgEnum("vendor_order_transfer_status", [
  "pending",
  "confirmed",
  "cancelled",
]);

export const vendorOrderTransfersTable = pgTable("vendor_order_transfers", {
  id: serial("id").primaryKey(),
  checkoutId: integer("checkout_id").notNull().references(() => checkoutsTable.id, { onDelete: "cascade" }),
  orderId: integer("order_id").notNull().unique().references(() => ordersTable.id, { onDelete: "cascade" }),
  storeId: integer("store_id").notNull().references(() => storesTable.id),
  accountId: integer("account_id").notNull().references(() => vendorDirectTransferAccountsTable.id, { onDelete: "restrict" }),
  reference: text("reference").notNull().unique(),
  amountCents: integer("amount_cents").notNull(),
  status: vendorOrderTransferStatusEnum("status").notNull().default("pending"),
  confirmedByUserId: uuid("confirmed_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  cancelledByUserId: uuid("cancelled_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancellationReason: text("cancellation_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("vendor_order_transfers_checkout_idx").on(table.checkoutId),
  index("vendor_order_transfers_store_status_idx").on(table.storeId, table.status),
  check("vendor_order_transfer_amount_check", sql`${table.amountCents} > 0`),
  check(
    "vendor_order_transfer_state_check",
    sql`(${table.status} = 'pending' AND ${table.confirmedByUserId} IS NULL AND ${table.confirmedAt} IS NULL
        AND ${table.cancelledByUserId} IS NULL AND ${table.cancelledAt} IS NULL AND ${table.cancellationReason} IS NULL)
      OR (${table.status} = 'confirmed' AND ${table.confirmedByUserId} IS NOT NULL AND ${table.confirmedAt} IS NOT NULL
        AND ${table.cancelledByUserId} IS NULL AND ${table.cancelledAt} IS NULL AND ${table.cancellationReason} IS NULL)
      OR (${table.status} = 'cancelled' AND ${table.confirmedByUserId} IS NULL AND ${table.confirmedAt} IS NULL
        AND ${table.cancelledByUserId} IS NOT NULL AND ${table.cancelledAt} IS NOT NULL
        AND length(trim(${table.cancellationReason})) BETWEEN 8 AND 500)`,
  ),
]);

export type VendorOrderTransfer = typeof vendorOrderTransfersTable.$inferSelect;
export const insertVendorOrderTransferSchema = createInsertSchema(vendorOrderTransfersTable)
  .omit({ id: true, createdAt: true, updatedAt: true });
export type InsertVendorOrderTransfer = z.infer<typeof insertVendorOrderTransferSchema>;
