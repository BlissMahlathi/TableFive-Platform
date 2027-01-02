import { and, asc, desc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  categoriesTable, db, productsTable, storesTable, storeDeliveryRuleVersionsTable, storeDeliveryWindowsTable,
  vendorPayoutAccountsTable,
} from "@workspace/db";
import { vendorCanSell } from "./vendorPayoutPolicy";
import {
  deliveryRulesFeatureEnabled,
  deliveryScheduleState,
} from "./deliveryRulePolicy";

function isOpenNow(opensAt: string, closesAt: string, openingDays: string[] | null): boolean {
  const now = new Date();
  const weekday = new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg", weekday: "long",
  }).format(now).toLowerCase();
  if (openingDays?.length && !openingDays.some((day) => day.trim().toLowerCase() === weekday)) {
    return false;
  }
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now);
  return opensAt <= closesAt ? time >= opensAt && time < closesAt : time >= opensAt || time < closesAt;
}

/** Only approved, activated, payout-verified stores are ever visible. */
export async function publicVendors() {
  const stores = await db.select().from(storesTable)
    .where(and(eq(storesTable.status, "approved"), eq(storesTable.setupStatus, "active")))
    .orderBy(desc(storesTable.createdAt), asc(storesTable.name));
  const [products, deliveryRules] = await Promise.all([
    publicProducts(),
    deliveryRulesFeatureEnabled() && stores.length
      ? db.select().from(storeDeliveryRuleVersionsTable)
        .where(and(
          inArray(storeDeliveryRuleVersionsTable.storeId, stores.map((store) => store.id)),
          eq(storeDeliveryRuleVersionsTable.status, "active"),
        ))
      : Promise.resolve([]),
  ]);
  const deliveryWindows = deliveryRules.length
    ? await db.select().from(storeDeliveryWindowsTable)
      .where(inArray(storeDeliveryWindowsTable.ruleVersionId, deliveryRules.map((rule) => rule.id)))
    : [];
  const windowsByVersion = new Map<number, typeof deliveryWindows>();
  for (const window of deliveryWindows) {
    const current = windowsByVersion.get(window.ruleVersionId) ?? [];
    current.push(window);
    windowsByVersion.set(window.ruleVersionId, current);
  }
  const deliveryRuleByStore = new Map(deliveryRules.map((rule) => [rule.storeId, rule]));
  return stores.map((s) => {
    const rule = deliveryRuleByStore.get(s.id);
    const schedule = rule
      ? deliveryScheduleState({
          version: rule.version,
          timezone: rule.timezone,
          collectionEnabled: rule.collectionEnabled,
          deliveryEnabled: rule.deliveryEnabled,
          latitude: rule.latitude,
          longitude: rule.longitude,
          minimumOrderCents: rule.minimumOrderCents,
          baseDeliveryFeeCents: rule.baseDeliveryFeeCents,
          freeDeliveryThresholdCents: rule.freeDeliveryThresholdCents,
          defaultRadiusMeters: rule.defaultRadiusMeters,
        }, windowsByVersion.get(rule.id) ?? [])
      : {
          status: s.offersDelivery ? "legacy" as const : "not_offered" as const,
          radiusMeters: s.deliveryRadiusKm === null ? null : s.deliveryRadiusKm * 1000,
          feeCents: s.offersDelivery ? s.deliveryFeeCents : 0,
          activeWindowEndsAt: null,
          nextOpenAt: null,
        };
    return {
      ...s,
      offersDelivery: rule?.deliveryEnabled ?? s.offersDelivery,
      offersCollection: rule?.collectionEnabled ?? s.offersCollection,
      deliveryFeeCents: schedule.feeCents,
      deliverySchedule: {
        status: schedule.status,
        radiusMeters: schedule.radiusMeters,
        feeCents: schedule.feeCents,
        minimumOrderCents: rule?.minimumOrderCents ?? 0,
        activeWindowEndsAt: schedule.activeWindowEndsAt,
        nextOpenAt: schedule.nextOpenAt,
      },
      isOpen: isOpenNow(s.opensAt, s.closesAt, s.openingDays),
      productCount: products.filter((p) => p.storeId === s.id).length,
    };
  });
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
    .leftJoin(vendorPayoutAccountsTable, eq(productsTable.storeId, vendorPayoutAccountsTable.storeId))
    .innerJoin(categoriesTable, eq(productsTable.categoryId, categoriesTable.id))
    .leftJoin(parent, eq(categoriesTable.parentId, parent.id))
    .where(and(
      eq(storesTable.status, "approved"), eq(storesTable.setupStatus, "active"),
      eq(productsTable.isPublished, true),
      eq(categoriesTable.isActive, true), or(isNull(parent.id), eq(parent.isActive, true)),
      ...filters,
    ))
    .orderBy(asc(productsTable.id));
  return rows.map(({ product, store, payout, ...rest }) => ({
    ...product,
    ...rest,
    isAvailable: product.isAvailable && vendorCanSell(store, payout),
  }));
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
