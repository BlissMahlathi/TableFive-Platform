import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { check, index, integer, pgEnum, pgTable, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { storesTable } from "./catalog";
import { usersTable } from "./users";

export const vendorDirectTransferAccountStatusEnum = pgEnum("vendor_direct_transfer_account_status", [
  "pending_review",
  "approved",
  "action_required",
]);

export const vendorBankAccountTypeEnum = pgEnum("vendor_bank_account_type", [
  "personal",
  "business",
]);

export const vendorDirectTransferAccountsTable = pgTable("vendor_direct_transfer_accounts", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").notNull().unique().references(() => storesTable.id, { onDelete: "cascade" }),
  bankName: text("bank_name").notNull(),
  accountHolderName: text("account_holder_name").notNull(),
  accountNumber: text("account_number").notNull(),
  accountType: vendorBankAccountTypeEnum("account_type").notNull(),
  branchCode: text("branch_code"),
  status: vendorDirectTransferAccountStatusEnum("status").notNull().default("pending_review"),
  reviewMessage: text("review_message"),
  reviewedByUserId: uuid("reviewed_by_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("vendor_direct_transfer_accounts_status_idx").on(table.status),
  check("vendor_direct_transfer_account_bank_name_check", sql`length(trim(${table.bankName})) BETWEEN 2 AND 100`),
  check("vendor_direct_transfer_account_holder_check", sql`length(trim(${table.accountHolderName})) BETWEEN 2 AND 120`),
  check("vendor_direct_transfer_account_number_check", sql`${table.accountNumber} ~ '^[0-9]{6,20}$'`),
  check("vendor_direct_transfer_account_branch_check", sql`${table.branchCode} IS NULL OR ${table.branchCode} ~ '^[0-9]{1,8}$'`),
  check(
    "vendor_direct_transfer_account_review_check",
    sql`(${table.status} = 'pending_review' AND ${table.reviewedByUserId} IS NULL AND ${table.reviewedAt} IS NULL)
      OR (${table.status} IN ('approved', 'action_required') AND ${table.reviewedByUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL)`,
  ),
]);

export const insertVendorDirectTransferAccountSchema = createInsertSchema(vendorDirectTransferAccountsTable)
  .omit({ id: true, createdAt: true, updatedAt: true });
export type InsertVendorDirectTransferAccount = z.infer<typeof insertVendorDirectTransferAccountSchema>;
export type VendorDirectTransferAccount = typeof vendorDirectTransferAccountsTable.$inferSelect;
