import { sql } from "drizzle-orm";
import {
  type AnyPgColumn, boolean, check, customType, index, integer, numeric, pgEnum, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const vendorOnboardingStatusEnum = pgEnum("vendor_onboarding_status", [
  "pending", "approved", "payout_setup", "verification_pending", "active",
]);

export const storeStatusEnum = pgEnum("store_status", [
  "draft", "submitted", "under_review", "info_required", "approved", "rejected", "suspended",
]);

export const vendorSetupStatusEnum = pgEnum("vendor_setup_status", [
  "not_started", "in_progress", "ready_for_activation", "active",
]);

export const storesTable = pgTable("stores", {
  id: serial("id").primaryKey(),
  ownerUserId: uuid("owner_user_id").references(() => usersTable.id),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  businessType: text("business_type").notNull(),
  area: text("area").notNull(),
  logoUrl: text("logo_url"),
  coverUrl: text("cover_url"),
  opensAt: text("opens_at").notNull(),
  closesAt: text("closes_at").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  offersDelivery: boolean("offers_delivery").notNull().default(false),
  offersCollection: boolean("offers_collection").notNull().default(true),
  deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
  setupStatus: vendorSetupStatusEnum("setup_status").notNull().default("in_progress"),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  // Post-approval payout onboarding. Raw bank details stay with Paystack; only
  // the subaccount reference and verification outcome are stored.
  onboardingStatus: vendorOnboardingStatusEnum("onboarding_status").notNull().default("pending"),
  subaccountCode: text("subaccount_code"),
  payoutVerified: boolean("payout_verified").notNull().default(false),
  payoutVerificationStatus: text("payout_verification_status"),
  // Percentage TableFive keeps from each vendor's food subtotal. Admin-only.
  commissionRate: numeric("commission_rate", { precision: 5, scale: 2, mode: "number" }).notNull().default(10),
  ownerName: text("owner_name"),
  contactEmail: text("contact_email"),
  whatsappNumber: text("whatsapp_number"),
  physicalAddress: text("physical_address"),
  serviceArea: text("service_area"),
  openingDays: text("opening_days").array(),
  deliveryRadiusKm: integer("delivery_radius_km"),
  status: storeStatusEnum("status").notNull().default("draft"),
  featured: boolean("featured").notNull().default(false),
  isSample: boolean("is_sample").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("vendor_stores_setup_idx").on(t.setupStatus),
  check("stores_radius_check", sql`${t.deliveryRadiusKm} IS NULL OR ${t.deliveryRadiusKm} BETWEEN 1 AND 500`),
]);

// storeId null = marketplace-wide category managed by administrators.
export const categoriesTable = pgTable("categories", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").references(() => storesTable.id),
  parentId: integer("parent_id").references((): AnyPgColumn => categoriesTable.id),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
});

export const productsTable = pgTable("products", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").notNull().references(() => storesTable.id),
  categoryId: integer("category_id").notNull().references(() => categoriesTable.id),
  name: text("name").notNull(),
  description: text("description").notNull(),
  imageUrl: text("image_url"),
  galleryUrls: text("gallery_urls").array().notNull().default(sql`'{}'::text[]`),
  basePriceCents: integer("base_price_cents").notNull(),
  promoPriceCents: integer("promo_price_cents"),
  isAvailable: boolean("is_available").notNull().default(true),
  stockQuantity: integer("stock_quantity"),
  isPublished: boolean("is_published").notNull().default(false),
  featured: boolean("featured").notNull().default(false),
  prepMinutes: integer("prep_minutes").notNull(),
  ingredients: text("ingredients").array().notNull().default(sql`'{}'::text[]`),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  dietary: text("dietary").array().notNull().default(sql`'{}'::text[]`),
  portionInfo: text("portion_info"),
}, (t) => [
  index("products_store_idx").on(t.storeId),
  index("products_category_idx").on(t.categoryId),
  check("products_price_check", sql`${t.basePriceCents} >= 0 AND (${t.promoPriceCents} IS NULL OR ${t.promoPriceCents} >= 0)`),
  check("products_stock_check", sql`${t.stockQuantity} IS NULL OR ${t.stockQuantity} >= 0`),
]);

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

// Existing rows may retain legacy bytes; new images are stored in private object storage.
export const productPhotosTable = pgTable("product_photos", {
  id: uuid("id").primaryKey().defaultRandom(),
  storeId: integer("store_id").notNull().references(() => storesTable.id, { onDelete: "cascade" }),
  contentType: text("content_type").notNull(),
  data: bytea("data"),
  objectKey: text("object_key"),
  width: integer("width"),
  height: integer("height"),
  originalSizeBytes: integer("original_size_bytes"),
  processedSizeBytes: integer("processed_size_bytes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("product_photos_store_idx").on(t.storeId),
  uniqueIndex("product_photos_object_key_unique").on(t.objectKey),
  check("product_photos_storage_check", sql`${t.data} IS NOT NULL OR ${t.objectKey} IS NOT NULL`),
  check("product_photos_dimensions_check", sql`(${t.width} IS NULL AND ${t.height} IS NULL) OR (${t.width} > 0 AND ${t.height} > 0 AND ${t.width} <= 1600 AND ${t.height} <= 1600)`),
  check("product_photos_size_check", sql`(${t.originalSizeBytes} IS NULL OR ${t.originalSizeBytes} BETWEEN 1 AND 8388608) AND (${t.processedSizeBytes} IS NULL OR ${t.processedSizeBytes} > 0)`),
]);

export const modifierGroupsTable = pgTable("modifier_groups", {
  id: serial("id").primaryKey(),
  storeId: integer("store_id").notNull().references(() => storesTable.id),
  name: text("name").notNull(),
  description: text("description"),
  minSelect: integer("min_select").notNull().default(0),
  maxSelect: integer("max_select").notNull().default(1),
  isActive: boolean("is_active").notNull().default(true),
}, (t) => [check("modifier_groups_select_check", sql`${t.minSelect} >= 0 AND ${t.maxSelect} >= 1 AND ${t.minSelect} <= ${t.maxSelect}`)]);

export const modifierOptionsTable = pgTable("modifier_options", {
  id: serial("id").primaryKey(),
  groupId: integer("group_id").notNull().references(() => modifierGroupsTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  priceDeltaCents: integer("price_delta_cents").notNull().default(0),
  isDefault: boolean("is_default").notNull().default(false),
  isAvailable: boolean("is_available").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
}, (t) => [index("modifier_options_group_idx").on(t.groupId)]);

export const productModifierGroupsTable = pgTable("product_modifier_groups", {
  productId: integer("product_id").notNull().references(() => productsTable.id, { onDelete: "cascade" }),
  groupId: integer("group_id").notNull().references(() => modifierGroupsTable.id, { onDelete: "cascade" }),
  sortOrder: integer("sort_order").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.productId, t.groupId] })]);
