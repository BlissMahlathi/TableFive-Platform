import { sql } from "drizzle-orm";
import { boolean, check, integer, jsonb, pgEnum, pgTable, serial, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const vendorApplicationStatusEnum = pgEnum("vendor_application_status", [
  "draft",
  "submitted",
  "under_review",
  "info_required",
  "approved",
  "rejected",
  "suspended",
]);

export const vendorApplicationsTable = pgTable("vendor_applications", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => usersTable.id),
  storeName: text("store_name").notNull(),
  description: text("description").notNull(),
  businessType: text("business_type").notNull(),
  area: text("area").notNull(),
  opensAt: text("opens_at").notNull(),
  closesAt: text("closes_at").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  offersDelivery: boolean("offers_delivery").notNull().default(false),
  offersCollection: boolean("offers_collection").notNull().default(true),
  deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
  draftData: jsonb("draft_data").$type<Record<string, unknown>>(),
  ownerName: text("owner_name"),
  contactEmail: text("contact_email"),
  whatsappNumber: text("whatsapp_number"),
  physicalAddress: text("physical_address"),
  serviceArea: text("service_area"),
  openingDays: text("opening_days").array(),
  deliveryRadiusKm: integer("delivery_radius_km"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  status: vendorApplicationStatusEnum("status").notNull().default("draft"),
  reviewMessage: text("review_message"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique("vendor_applications_user_unique").on(t.userId),
  check("vendor_applications_prep_check", sql`${t.prepMinutes} BETWEEN 1 AND 600`),
  check("vendor_applications_fee_check", sql`${t.deliveryFeeCents} BETWEEN 0 AND 10000000`),
  check("vendor_applications_radius_check", sql`${t.deliveryRadiusKm} IS NULL OR ${t.deliveryRadiusKm} BETWEEN 1 AND 500`),
  check("vendor_applications_fulfilment_check", sql`${t.offersDelivery} OR ${t.offersCollection}`),
]);
