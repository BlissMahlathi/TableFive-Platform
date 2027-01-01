import { Router, type IRouter } from "express";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  checkoutsTable,
  db,
  ordersTable,
  storesTable,
} from "@workspace/db";
import { requireAdmin, requireUser, type AppUser } from "../middlewares/auth";

const router: IRouter = Router();

function qualifies(orderStatus: string): boolean {
  return orderStatus !== "pending_payment"
    && orderStatus !== "cancelled"
    && orderStatus !== "refunded";
}

router.get("/vendor/analytics", requireUser, async (req, res): Promise<void> => {
  const user = res.locals.user as AppUser;
  if (user.role === "customer") {
    res.status(403).json({ error: "Vendor access required" });
    return;
  }
  const stores = await db.select().from(storesTable)
    .where(eq(storesTable.ownerUserId, user.id)).orderBy(asc(storesTable.id));
  const store = stores.find((item) => item.status === "approved");
  if (!store) {
    res.status(403).json({ error: "Approved vendor store required" });
    return;
  }

  const paidCheckouts = await db.select({ id: checkoutsTable.id })
    .from(checkoutsTable).where(eq(checkoutsTable.status, "paid"));
  const paidIds = paidCheckouts.map((checkout) => checkout.id);
  const rows = paidIds.length
    ? await db.select().from(ordersTable)
      .where(and(eq(ordersTable.storeId, store.id), inArray(ordersTable.checkoutId, paidIds)))
    : [];
  const qualifying = rows.filter((order) => qualifies(order.status));
  const totals = qualifying.reduce((sum, order) => sum + order.totalCents, 0);
  const customers = new Map<string, number>();
  for (const order of qualifying) customers.set(order.customerUserId, (customers.get(order.customerUserId) ?? 0) + 1);

  res.json({
    storeId: store.id,
    qualifyingPaidOrders: qualifying.length,
    vendorAovCents: qualifying.length ? Math.round(totals / qualifying.length) : 0,
    firstTimeCustomers: [...customers.values()].filter((count) => count === 1).length,
    repeatCustomers: [...customers.values()].filter((count) => count > 1).length,
  });
});

router.get("/admin/analytics/retention", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const paidCheckouts = await db.select({ id: checkoutsTable.id, totalCents: checkoutsTable.totalCents })
    .from(checkoutsTable).where(eq(checkoutsTable.status, "paid"));
  const paidIds = paidCheckouts.map((checkout) => checkout.id);
  const rows = paidIds.length
    ? await db.select().from(ordersTable)
      .where(inArray(ordersTable.checkoutId, paidIds))
      .orderBy(asc(ordersTable.createdAt))
    : [];
  const qualifying = rows.filter((order) => qualifies(order.status));

  const customerOrders = new Map<string, typeof qualifying>();
  for (const order of qualifying) {
    const existing = customerOrders.get(order.customerUserId) ?? [];
    existing.push(order);
    customerOrders.set(order.customerUserId, existing);
  }
  let repeatWithin14Days = 0;
  for (const orders of customerOrders.values()) {
    if (orders.length < 2) continue;
    for (let index = 1; index < orders.length; index += 1) {
      const previous = orders[index - 1]!.createdAt;
      const current = orders[index]!.createdAt;
      const days = (current.getTime() - previous.getTime()) / 86_400_000;
      if (days >= 0 && days <= 14) {
        repeatWithin14Days += 1;
        break;
      }
    }
  }

  const marketplaceAovCents = paidIds.length
    ? (() => {
        const marketCheckouts = [...new Set(qualifying.map((order) => order.checkoutId))];
        const checkoutTotals = paidCheckouts
          .filter((checkout) => marketCheckouts.includes(checkout.id))
          .reduce((sum, checkout) => sum + checkout.totalCents, 0);
        return marketCheckouts.length ? Math.round(checkoutTotals / marketCheckouts.length) : 0;
      })()
    : 0;

  res.json({
    qualifyingPaidOrders: qualifying.length,
    uniquePaidCustomers: customerOrders.size,
    repeatCustomersWithin14Days: repeatWithin14Days,
    marketplaceAovCents,
  });
});

export default router;
