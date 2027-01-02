import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import {
  check, foreignKey, index, integer, pgEnum, pgTable, serial, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { ordersTable } from "./orders";
import { storesTable } from "./catalog";
import { storeDeliveryRuleVersionsTable, storeDeliveryWindowsTable } from "./delivery-rules";
import { usersTable } from "./users";

export const financialPolicyStatusEnum = pgEnum("financial_policy_status", [
  "draft", "active", "retired",
]);

export const deliveryResponsiblePartyEnum = pgEnum("delivery_responsible_party", [
  "vendor", "delivery_partner", "platform",
]);

export const financialPolicyVersionsTable = pgTable("financial_policy_versions", {
  id: serial("id").primaryKey(),
  status: financialPolicyStatusEnum("status").notNull().default("draft"),
  // Null means no commission rate has been agreed. Never default to 10%.
  commissionRateBps: integer("commission_rate_bps"),
  changeReason: text("change_reason").notNull(),
  createdBy: uuid("created_by").notNull().references(() => usersTable.id),
  approvedBy: uuid("approved_by").references(() => usersTable.id),
  effectiveAt: timestamp("effective_at", { withTimezone: true }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("financial_policy_commission_bps_check", sql`${table.commissionRateBps} IS NULL OR ${table.commissionRateBps} BETWEEN 0 AND 10000`),
  check("financial_policy_active_approval_check", sql`${table.status} <> 'active' OR (${table.commissionRateBps} IS NOT NULL AND ${table.approvedBy} IS NOT NULL AND ${table.approvedAt} IS NOT NULL AND ${table.effectiveAt} IS NOT NULL)`),
  uniqueIndex("financial_policy_single_active_idx").on(table.status).where(sql`${table.status} = 'active'`),
]);

export const vendorCommissionOverridesTable = pgTable("vendor_commission_overrides", {
  id: serial("id").primaryKey(),
  policyVersionId: integer("policy_version_id").notNull().references(() => financialPolicyVersionsTable.id),
  storeId: integer("store_id").notNull().references(() => storesTable.id),
  commissionRateBps: integer("commission_rate_bps").notNull(),
  agreementReference: text("agreement_reference").notNull(),
  approvedBy: uuid("approved_by").references(() => usersTable.id),
  effectiveAt: timestamp("effective_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("vendor_commission_override_policy_store_idx").on(table.policyVersionId, table.storeId),
  check("vendor_commission_override_bps_check", sql`${table.commissionRateBps} BETWEEN 0 AND 10000`),
]);

export const deliveryPartnerStatusEnum = pgEnum("delivery_partner_status", [
  "active", "inactive",
]);

export const deliveryPartnersTable = pgTable("delivery_partners", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  status: deliveryPartnerStatusEnum("status").notNull().default("active"),
  // A provider recipient is deliberately not assumed or stored until supported.
  settlementRecipientReference: text("settlement_recipient_reference"),
  createdBy: uuid("created_by").notNull().references(() => usersTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("delivery_partners_status_idx").on(table.status),
]);

export const storeDeliveryPoliciesTable = pgTable("store_delivery_policies", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").notNull().unique().references(() => storesTable.id),
  responsibleParty: deliveryResponsiblePartyEnum("responsible_party").notNull(),
  deliveryPartnerId: integer("delivery_partner_id").references(() => deliveryPartnersTable.id),
  coordinationFeeCents: integer("coordination_fee_cents"),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  updatedBy: uuid("updated_by").notNull().references(() => usersTable.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("store_delivery_policy_partner_check", sql`(${table.responsibleParty} = 'delivery_partner') = (${table.deliveryPartnerId} IS NOT NULL)`),
  check("store_delivery_policy_coordination_fee_check", sql`${table.coordinationFeeCents} IS NULL OR ${table.coordinationFeeCents} >= 0`),
]);

export const orderDeliveryAllocationsTable = pgTable("order_delivery_allocations", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().unique().references(() => ordersTable.id),
  // Manual vendor transfers have no approved commission-policy snapshot.
  policyVersionId: integer("policy_version_id").references(() => financialPolicyVersionsTable.id),
  deliveryRuleVersionId: integer("delivery_rule_version_id")
    .references(() => storeDeliveryRuleVersionsTable.id),
  deliveryWindowId: integer("delivery_window_id"),
  responsibleParty: deliveryResponsiblePartyEnum("responsible_party").notNull(),
  deliveryPartnerId: integer("delivery_partner_id").references(() => deliveryPartnersTable.id),
  deliveryFeeCents: integer("delivery_fee_cents").notNull(),
  coordinationFeeCents: integer("coordination_fee_cents").notNull().default(0),
  recipientAmountCents: integer("recipient_amount_cents").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("order_delivery_allocation_partner_check", sql`(${table.responsibleParty} = 'delivery_partner') = (${table.deliveryPartnerId} IS NOT NULL)`),
  check("order_delivery_rule_snapshot_pair_check", sql`(${table.deliveryRuleVersionId} IS NULL) = (${table.deliveryWindowId} IS NULL)`),
  check("order_delivery_allocation_amounts_check", sql`${table.deliveryFeeCents} >= 0 AND ${table.coordinationFeeCents} >= 0 AND ${table.coordinationFeeCents} <= ${table.deliveryFeeCents} AND ${table.recipientAmountCents} = ${table.deliveryFeeCents} - ${table.coordinationFeeCents}`),
  foreignKey({
    name: "order_delivery_rule_window_fk",
    columns: [table.deliveryWindowId, table.deliveryRuleVersionId],
    foreignColumns: [storeDeliveryWindowsTable.id, storeDeliveryWindowsTable.ruleVersionId],
  }),
]);

export const insertFinancialPolicyVersionSchema = createInsertSchema(financialPolicyVersionsTable)
  .omit({ id: true, createdAt: true });
export type InsertFinancialPolicyVersion = z.infer<typeof insertFinancialPolicyVersionSchema>;
export type FinancialPolicyVersion = typeof financialPolicyVersionsTable.$inferSelect;

export const insertVendorCommissionOverrideSchema = createInsertSchema(vendorCommissionOverridesTable)
  .omit({ id: true, createdAt: true });
export type InsertVendorCommissionOverride = z.infer<typeof insertVendorCommissionOverrideSchema>;
export type VendorCommissionOverride = typeof vendorCommissionOverridesTable.$inferSelect;

export const insertDeliveryPartnerSchema = createInsertSchema(deliveryPartnersTable)
  .omit({ id: true, createdAt: true, updatedAt: true });
export type InsertDeliveryPartner = z.infer<typeof insertDeliveryPartnerSchema>;
export type DeliveryPartner = typeof deliveryPartnersTable.$inferSelect;

export const insertStoreDeliveryPolicySchema = createInsertSchema(storeDeliveryPoliciesTable)
  .omit({ id: true, updatedAt: true });
export type InsertStoreDeliveryPolicy = z.infer<typeof insertStoreDeliveryPolicySchema>;
export type StoreDeliveryPolicy = typeof storeDeliveryPoliciesTable.$inferSelect;

export const insertOrderDeliveryAllocationSchema = createInsertSchema(orderDeliveryAllocationsTable)
  .omit({ id: true, createdAt: true });
export type InsertOrderDeliveryAllocation = z.infer<typeof insertOrderDeliveryAllocationSchema>;
export type OrderDeliveryAllocation = typeof orderDeliveryAllocationsTable.$inferSelect;
