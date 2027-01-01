import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import {
  check, index, integer, jsonb, pgEnum, pgTable, serial, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { ordersTable, paymentsTable } from "./orders";
import { deliveryPartnersTable } from "./financial-policy";
import { storesTable } from "./catalog";
import { usersTable } from "./users";

export const refundCaseStatusEnum = pgEnum("refund_case_status", [
  "submitted", "awaiting_vendor", "under_review", "approved", "rejected",
  "refund_pending", "refunded", "escalated", "closed",
]);

export const refundResponsibilityEnum = pgEnum("refund_responsibility", [
  "vendor", "platform", "delivery_partner", "customer", "unresolved",
]);

export const refundTransactionStatusEnum = pgEnum("refund_transaction_status", [
  "pending", "succeeded", "failed", "needs_reconciliation",
]);

export const financialAdjustmentTypeEnum = pgEnum("financial_adjustment_type", [
  "commission_reversal", "vendor_liability", "platform_loss",
  "delivery_partner_liability", "customer_liability", "processor_fee", "recovery",
]);

export const refundCasesTable = pgTable("refund_cases", {
  id: serial("id").primaryKey(),
  reference: text("reference").notNull().unique(),
  orderId: integer("order_id").notNull().references(() => ordersTable.id),
  customerUserId: uuid("customer_user_id").notNull().references(() => usersTable.id),
  reasonCode: text("reason_code").notNull(),
  description: text("description").notNull(),
  requestedAmountCents: integer("requested_amount_cents").notNull(),
  approvedAmountCents: integer("approved_amount_cents"),
  status: refundCaseStatusEnum("status").notNull().default("submitted"),
  responsibility: refundResponsibilityEnum("responsibility").notNull().default("unresolved"),
  decisionNote: text("decision_note"),
  decidedBy: uuid("decided_by").references(() => usersTable.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("refund_cases_order_idx").on(table.orderId),
  index("refund_cases_customer_idx").on(table.customerUserId, table.createdAt),
  index("refund_cases_status_idx").on(table.status, table.createdAt),
  check("refund_cases_amounts_check", sql`${table.requestedAmountCents} > 0 AND (${table.approvedAmountCents} IS NULL OR ${table.approvedAmountCents} >= 0)`),
  check("refund_cases_decision_check", sql`${table.status} NOT IN ('approved', 'rejected', 'refund_pending', 'refunded', 'closed') OR (${table.decidedBy} IS NOT NULL AND ${table.decidedAt} IS NOT NULL)`),
]);

export const refundCaseMessagesTable = pgTable("refund_case_messages", {
  id: serial("id").primaryKey(),
  caseId: integer("case_id").notNull().references(() => refundCasesTable.id),
  authorUserId: uuid("author_user_id").notNull().references(() => usersTable.id),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("refund_case_messages_case_idx").on(table.caseId, table.createdAt),
]);

export const refundCaseEvidenceTable = pgTable("refund_case_evidence", {
  id: serial("id").primaryKey(),
  caseId: integer("case_id").notNull().references(() => refundCasesTable.id),
  uploadedBy: uuid("uploaded_by").notNull().references(() => usersTable.id),
  objectKey: text("object_key").notNull().unique(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("refund_case_evidence_case_idx").on(table.caseId, table.createdAt),
  check("refund_case_evidence_size_check", sql`${table.sizeBytes} > 0 AND ${table.sizeBytes} <= 10485760`),
]);

export const refundCaseEventsTable = pgTable("refund_case_events", {
  id: serial("id").primaryKey(),
  caseId: integer("case_id").notNull().references(() => refundCasesTable.id),
  actorUserId: uuid("actor_user_id").references(() => usersTable.id),
  eventType: text("event_type").notNull(),
  detail: jsonb("detail").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("refund_case_events_case_idx").on(table.caseId, table.createdAt),
]);

export const refundTransactionsTable = pgTable("refund_transactions", {
  id: serial("id").primaryKey(),
  caseId: integer("case_id").notNull().references(() => refundCasesTable.id),
  paymentId: integer("payment_id").notNull().references(() => paymentsTable.id),
  provider: text("provider").notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  providerReference: text("provider_reference").unique(),
  providerEventHash: text("provider_event_hash").unique(),
  amountCents: integer("amount_cents").notNull(),
  status: refundTransactionStatusEnum("status").notNull().default("pending"),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("refund_transactions_case_unique_idx").on(table.caseId),
  index("refund_transactions_payment_idx").on(table.paymentId, table.status),
  check("refund_transactions_amount_check", sql`${table.amountCents} > 0`),
]);

export const financialAdjustmentsTable = pgTable("financial_adjustments", {
  id: serial("id").primaryKey(),
  caseId: integer("case_id").notNull().references(() => refundCasesTable.id),
  orderId: integer("order_id").notNull().references(() => ordersTable.id),
  paymentId: integer("payment_id").notNull().references(() => paymentsTable.id),
  storeId: integer("store_id").references(() => storesTable.id),
  deliveryPartnerId: integer("delivery_partner_id").references(() => deliveryPartnersTable.id),
  refundTransactionId: integer("refund_transaction_id").notNull().references(() => refundTransactionsTable.id),
  adjustmentType: financialAdjustmentTypeEnum("adjustment_type").notNull(),
  amountCents: integer("amount_cents").notNull(),
  reason: text("reason").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  actorUserId: uuid("actor_user_id").notNull().references(() => usersTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("financial_adjustments_idempotency_idx").on(table.idempotencyKey),
  index("financial_adjustments_case_idx").on(table.caseId, table.createdAt),
  check("financial_adjustments_amount_check", sql`${table.amountCents} > 0`),
]);

export const insertRefundCaseSchema = createInsertSchema(refundCasesTable)
  .omit({ id: true, reference: true, status: true, responsibility: true, approvedAmountCents: true, decisionNote: true, decidedBy: true, decidedAt: true, createdAt: true, updatedAt: true });
export type InsertRefundCase = z.infer<typeof insertRefundCaseSchema>;
export type RefundCase = typeof refundCasesTable.$inferSelect;

export const insertRefundCaseMessageSchema = createInsertSchema(refundCaseMessagesTable)
  .omit({ id: true, createdAt: true });
export type InsertRefundCaseMessage = z.infer<typeof insertRefundCaseMessageSchema>;
export type RefundCaseMessage = typeof refundCaseMessagesTable.$inferSelect;

export const insertRefundCaseEvidenceSchema = createInsertSchema(refundCaseEvidenceTable)
  .omit({ id: true, createdAt: true });
export type InsertRefundCaseEvidence = z.infer<typeof insertRefundCaseEvidenceSchema>;
export type RefundCaseEvidence = typeof refundCaseEvidenceTable.$inferSelect;

export const insertRefundCaseEventSchema = createInsertSchema(refundCaseEventsTable)
  .omit({ id: true, createdAt: true });
export type InsertRefundCaseEvent = z.infer<typeof insertRefundCaseEventSchema>;
export type RefundCaseEvent = typeof refundCaseEventsTable.$inferSelect;

export const insertRefundTransactionSchema = createInsertSchema(refundTransactionsTable)
  .omit({ id: true, providerReference: true, status: true, confirmedAt: true, createdAt: true, updatedAt: true });
export type InsertRefundTransaction = z.infer<typeof insertRefundTransactionSchema>;
export type RefundTransaction = typeof refundTransactionsTable.$inferSelect;

export const insertFinancialAdjustmentSchema = createInsertSchema(financialAdjustmentsTable)
  .omit({ id: true, createdAt: true });
export type InsertFinancialAdjustment = z.infer<typeof insertFinancialAdjustmentSchema>;
export type FinancialAdjustment = typeof financialAdjustmentsTable.$inferSelect;
