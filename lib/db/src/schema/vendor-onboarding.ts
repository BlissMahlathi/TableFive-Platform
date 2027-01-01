import { index, integer, pgEnum, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { storesTable } from "./catalog";

export const vendorPayoutStatusEnum = pgEnum("vendor_payout_status", [
  "not_started", "pending_verification", "verified", "action_required",
]);

// Bank details stay with the payment provider. This table stores only the
// verification workflow and a non-sensitive provider reference.
export const vendorPayoutAccountsTable = pgTable("vendor_payout_accounts", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").notNull().unique().references(() => storesTable.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("paystack"),
  providerReference: text("provider_reference").notNull().unique(),
  status: vendorPayoutStatusEnum("status").notNull().default("pending_verification"),
  accountHolderName: text("account_holder_name").notNull(),
  accountHolderVerifiedAt: timestamp("account_holder_verified_at", { withTimezone: true }),
  reviewMessage: text("review_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("vendor_payout_accounts_status_idx").on(t.status)]);
