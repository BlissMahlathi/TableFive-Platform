import { and, asc, desc, eq, type SQL } from "drizzle-orm";
import { categoriesTable, db, productsTable, storesTable } from "@workspace/db";

function isOpenNow(opensAt: string, closesAt: string): boolean {
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date());
  return opensAt <= closesAt ? now >= opensAt && now < closesAt : now >= opensAt || now < closesAt;
}

/** Only approved stores are ever visible to the public. */
export async function publicVendors() {
  const stores = await db.select().from(storesTable)
    .where(eq(storesTable.status, "approved"))
    .orderBy(desc(storesTable.createdAt), asc(storesTable.name));
  const products = await db.select({ storeId: productsTable.storeId }).from(productsTable)
    .where(eq(productsTable.isPublished, true));
  return stores.map((s) => ({
    ...s,
    isOpen: isOpenNow(s.opensAt, s.closesAt),
    productCount: products.filter((p) => p.storeId === s.id).length,
  }));
}

export async function publicProducts(...filters: SQL[]) {
  const rows = await db.select({
    product: productsTable,
    categoryName: categoriesTable.name,
    categorySlug: categoriesTable.slug,
    categoryId: categoriesTable.id,
    parentId: categoriesTable.parentId,
    vendorName: storesTable.name,
    vendorSlug: storesTable.slug,
    isSample: storesTable.isSample,
  }).from(productsTable)
    .innerJoin(storesTable, eq(productsTable.storeId, storesTable.id))
    .innerJoin(categoriesTable, eq(productsTable.categoryId, categoriesTable.id))
    .where(and(eq(storesTable.status, "approved"), eq(productsTable.isPublished, true), ...filters))
    .orderBy(asc(productsTable.id));
  return rows.map(({ product, ...rest }) => ({ ...product, ...rest }));
}
