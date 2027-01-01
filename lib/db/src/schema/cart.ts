import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, primaryKey, serial, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { modifierGroupsTable, modifierOptionsTable, productsTable, storesTable } from "./catalog";
import { usersTable } from "./users";
import { checkoutsTable } from "./orders";

export const cartsTable = pgTable("carts", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull().unique().references(() => usersTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItemsTable = pgTable("cart_items", {
  id: serial("id").primaryKey(),
  cartId: integer("cart_id").notNull().references(() => cartsTable.id, { onDelete: "cascade" }),
  storeId: integer("store_id").notNull().references(() => storesTable.id, { onDelete: "cascade" }),
  productId: integer("product_id").notNull().references(() => productsTable.id, { onDelete: "cascade" }),
  checkoutId: integer("checkout_id").references(() => checkoutsTable.id, { onDelete: "set null" }),
  quantity: integer("quantity").notNull(),
  instructions: text("instructions"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("cart_items_cart_idx").on(t.cartId),
  index("cart_items_store_idx").on(t.storeId),
  check("cart_items_quantity_check", sql`${t.quantity} BETWEEN 1 AND 20`),
]);

export const cartItemModifiersTable = pgTable("cart_item_modifiers", {
  cartItemId: integer("cart_item_id").notNull().references(() => cartItemsTable.id, { onDelete: "cascade" }),
  groupId: integer("group_id").notNull().references(() => modifierGroupsTable.id, { onDelete: "cascade" }),
  optionId: integer("option_id").notNull().references(() => modifierOptionsTable.id, { onDelete: "cascade" }),
}, (t) => [
  primaryKey({ columns: [t.cartItemId, t.optionId] }),
  index("cart_item_modifiers_item_idx").on(t.cartItemId),
]);
