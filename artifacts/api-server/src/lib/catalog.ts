import { and, asc, desc, eq, isNull, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { categoriesTable, db, productsTable, storesTable, vendorPayoutAccountsTable } from "@workspace/db";
import { vendorCanSell } from "./vendorPayoutPolicy";

function isOpenNow(opensAt: string, closesAt: string): boolean {
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date());
  return opensAt <= closesAt ? now >= opensAt && now < closesAt : now >= opensAt || now < closesAt;
}

/** Only approved, activated, payout-verified stores are ever visible. */
export async function publicVendors() {
  const [stores, payouts] = await Promise.all([
    db.select().from(storesTable)
    .where(and(eq(storesTable.status, "approved"), eq(storesTable.setupStatus, "active")))
    .orderBy(desc(storesTable.createdAt), asc(storesTable.name)),
    db.select().from(vendorPayoutAccountsTable).where(eq(vendorPayoutAccountsTable.status, "verified")),
  ]);
  const payoutByStore = new Map(payouts.map((payout) => [payout.storeId, payout]));
  const eligibleStores = stores.filter((store) => vendorCanSell(store, payoutByStore.get(store.id)));
  const products = await publicProducts();
  return eligibleStores.map((s) => ({
    ...s,
    isOpen: isOpenNow(s.opensAt, s.closesAt),
    productCount: products.filter((p) => p.storeId === s.id).length,
  }));
}

export async function publicProducts(...filters: SQL[]) {
  // Deactivating a category (or its parent) takes its dishes off the public menu.
  const parent = alias(categoriesTable, "parent_category");
  const rows = await db.select({
    product: productsTable,
    categoryName: categoriesTable.name,
    categorySlug: categoriesTable.slug,
    categoryId: categoriesTable.id,
    parentId: categoriesTable.parentId,
    categorySortOrder: categoriesTable.sortOrder,
    categoryStoreId: categoriesTable.storeId,
    parentSortOrder: parent.sortOrder,
    parentStoreId: parent.storeId,
    vendorName: storesTable.name,
    vendorSlug: storesTable.slug,
    isSample: storesTable.isSample,
    store: storesTable,
    payout: vendorPayoutAccountsTable,
  }).from(productsTable)
    .innerJoin(storesTable, eq(productsTable.storeId, storesTable.id))
    .innerJoin(vendorPayoutAccountsTable, eq(vendorPayoutAccountsTable.storeId, storesTable.id))
    .innerJoin(categoriesTable, eq(productsTable.categoryId, categoriesTable.id))
    .leftJoin(parent, eq(categoriesTable.parentId, parent.id))
    .where(and(
      eq(storesTable.status, "approved"), eq(storesTable.setupStatus, "active"),
      eq(vendorPayoutAccountsTable.status, "verified"),
      eq(productsTable.isPublished, true),
      eq(categoriesTable.isActive, true), or(isNull(parent.id), eq(parent.isActive, true)),
      ...filters,
    ))
    .orderBy(asc(productsTable.id));
  return rows
    .filter(({ store, payout }) => vendorCanSell(store, payout))
    .map(({ product, store: _store, payout: _payout, ...rest }) => ({ ...product, ...rest }));
}

type MenuRow = Awaited<ReturnType<typeof publicProducts>>[number];

/** Storefront order: the vendor's own categories in their chosen order, then marketplace ones. */
export function byMenuOrder(a: MenuRow, b: MenuRow): number {
  const key = (p: MenuRow) => [
    p.categoryStoreId === null ? 1 : 0,
    p.parentStoreId ? p.parentSortOrder! : p.categorySortOrder,
    p.categoryId,
    p.id,
  ];
  const other = key(b);
  return key(a).map((value, i) => value - other[i]!).find((diff) => diff !== 0) ?? 0;
}
