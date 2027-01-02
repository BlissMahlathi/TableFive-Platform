import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import {
  boolean, check, doublePrecision, index, integer, pgEnum, pgTable, serial, text,
  timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";
import { storesTable } from "./catalog";
import { usersTable } from "./users";

export const storeDeliveryRuleStatusEnum = pgEnum("store_delivery_rule_status", [
  "active",
  "retired",
]);

export const storeDeliveryRuleVersionsTable = pgTable("store_delivery_rule_versions", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").notNull().references(() => storesTable.id),
  version: integer("version").notNull(),
  status: storeDeliveryRuleStatusEnum("status").notNull().default("active"),
  timezone: text("timezone").notNull().default("Africa/Johannesburg"),
  collectionEnabled: boolean("collection_enabled").notNull().default(true),
  deliveryEnabled: boolean("delivery_enabled").notNull().default(false),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  minimumOrderCents: integer("minimum_order_cents").notNull().default(0),
  baseDeliveryFeeCents: integer("base_delivery_fee_cents").notNull().default(0),
  freeDeliveryThresholdCents: integer("free_delivery_threshold_cents"),
  defaultRadiusMeters: integer("default_radius_meters").notNull().default(1000),
  createdBy: uuid("created_by").notNull().references(() => usersTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("store_delivery_rule_store_version_idx").on(table.storeId, table.version),
  uniqueIndex("store_delivery_rule_active_store_idx").on(table.storeId)
    .where(sql`${table.status} = 'active'`),
  index("store_delivery_rule_store_status_idx").on(table.storeId, table.status),
  check("store_delivery_rule_version_check", sql`${table.version} >= 1`),
  check("store_delivery_rule_timezone_check", sql`${table.timezone} = 'Africa/Johannesburg'`),
  check("store_delivery_rule_fulfilment_check", sql`${table.collectionEnabled} OR ${table.deliveryEnabled}`),
  check("store_delivery_rule_coordinates_check", sql`(${table.latitude} IS NULL) = (${table.longitude} IS NULL)
    AND (NOT ${table.deliveryEnabled} OR (${table.latitude} BETWEEN -90 AND 90 AND ${table.longitude} BETWEEN -180 AND 180))`),
  check("store_delivery_rule_amounts_check", sql`${table.minimumOrderCents} BETWEEN 0 AND 10000000
    AND ${table.baseDeliveryFeeCents} BETWEEN 0 AND 10000000
    AND (${table.freeDeliveryThresholdCents} IS NULL OR ${table.freeDeliveryThresholdCents} BETWEEN 0 AND 10000000)`),
  check("store_delivery_rule_radius_check", sql`${table.defaultRadiusMeters} BETWEEN 100 AND 500000`),
]);

export const storeDeliveryWindowsTable = pgTable("store_delivery_windows", {
  id: serial("id").primaryKey(),
  ruleVersionId: integer("rule_version_id").notNull()
    .references(() => storeDeliveryRuleVersionsTable.id, { onDelete: "cascade" }),
  dayOfWeek: integer("day_of_week").notNull(),
  startLocalTime: text("start_local_time").notNull(),
  endLocalTime: text("end_local_time").notNull(),
  deliveryAllowed: boolean("delivery_allowed").notNull().default(true),
  radiusMeters: integer("radius_meters"),
  deliveryFeeOverrideCents: integer("delivery_fee_override_cents"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("store_delivery_windows_rule_day_idx").on(table.ruleVersionId, table.dayOfWeek),
  uniqueIndex("store_delivery_windows_id_version_idx").on(table.id, table.ruleVersionId),
  check("store_delivery_window_day_check", sql`${table.dayOfWeek} BETWEEN 0 AND 6`),
  check("store_delivery_window_times_check", sql`${table.startLocalTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND ${table.endLocalTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND ${table.startLocalTime} <> ${table.endLocalTime}`),
  check("store_delivery_window_radius_check", sql`${table.radiusMeters} IS NULL OR ${table.radiusMeters} BETWEEN 100 AND 500000`),
  check("store_delivery_window_fee_check", sql`${table.deliveryFeeOverrideCents} IS NULL
    OR ${table.deliveryFeeOverrideCents} BETWEEN 0 AND 10000000`),
]);

export const insertStoreDeliveryRuleVersionSchema = createInsertSchema(storeDeliveryRuleVersionsTable)
  .omit({ id: true, createdAt: true });
export type InsertStoreDeliveryRuleVersion = z.infer<typeof insertStoreDeliveryRuleVersionSchema>;
export type StoreDeliveryRuleVersion = typeof storeDeliveryRuleVersionsTable.$inferSelect;

export const insertStoreDeliveryWindowSchema = createInsertSchema(storeDeliveryWindowsTable)
  .omit({ id: true, createdAt: true });
export type InsertStoreDeliveryWindow = z.infer<typeof insertStoreDeliveryWindowSchema>;
export type StoreDeliveryWindow = typeof storeDeliveryWindowsTable.$inferSelect;
