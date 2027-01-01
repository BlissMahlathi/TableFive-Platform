import { createHash, randomInt } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import {
  auditLogsTable,
  cartItemModifiersTable,
  cartItemsTable,
  cartsTable,
  checkoutsTable,
  db,
  deliveryPartnersTable,
  financialAdjustmentsTable,
  financialPolicyVersionsTable,
  modifierGroupsTable,
  modifierOptionsTable,
  orderDeliveryAllocationsTable,
  refundCaseEventsTable,
  refundCasesTable,
  refundTransactionsTable,
  orderItemModifiersTable,
  orderItemsTable,
  orderStatusHistoryTable,
  ordersTable,
  paymentsTable,
  productsTable,
  productModifierGroupsTable,
  storesTable,
  storeDeliveryPoliciesTable,
  vendorCommissionOverridesTable,
  vendorPayoutAccountsTable,
  notificationsTable,
} from "@workspace/db";
import { allowedVendorTransitions, buildOrderTotals, canVendorTransition, type OrderStatus } from "../lib/orderPolicy";
import { InventoryReservationError, reserveCartInventory } from "../lib/inventoryPolicy";
import { CallbackUrlValidationError, resolvePaymentCallbackUrl } from "../lib/callbackUrl";
import { vendorCanSell } from "../lib/vendorPayoutPolicy";
import { refundAdjustmentType, selectUniqueRefundCandidate } from "../lib/refundPolicy";
import {
  getPaymentAdapter, initializePaystackTransaction, PaymentInitializationError,
  shouldIgnorePaymentEvent,
} from "../lib/paymentAdapter";
import { calculatePolicyDrivenSplit } from "../lib/paystack";
import {
  vendorPayoutOperationsEnabled,
} from "../lib/vendorPayoutPolicy";
import {
  mergeReorderQuantity,
  normalizeReorderInstructions,
  reorderConfigurationKey,
  reorderLineAvailable,
  resolveHistoricalModifier,
} from "../lib/reorderPolicy";
import { shouldRestoreRefundStock, shouldRestoreStock } from "../lib/inventoryPolicy";
import { requireAdmin, requireUser, type AppUser } from "../middlewares/auth";

const router: IRouter = Router();

class Refusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function withRefusal(handler: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await handler(req, res);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      res.status(error.status).json({ error: error.message });
    }
  };
}

function parseId(value: unknown): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw new Refusal(404, "Not found");
  return id;
}

type PaymentMethod = "online" | "pay_on_delivery";

function parsePaymentMethod(value: unknown): PaymentMethod {
  if (value === undefined) return "online";
  if (value === "online" || value === "pay_on_delivery") return value;
  throw new Refusal(400, "Choose Paystack online payment or pay on delivery");
}

async function hydrateOrders(orders: Array<typeof ordersTable.$inferSelect>) {
  if (!orders.length) return [];
  const orderIds = orders.map((o) => o.id);
  const storeIds = [...new Set(orders.map((o) => o.storeId))];

  const [stores, items, history] = await Promise.all([
    db.select({ id: storesTable.id, name: storesTable.name, slug: storesTable.slug })
      .from(storesTable).where(inArray(storesTable.id, storeIds)),
    db.select().from(orderItemsTable).where(inArray(orderItemsTable.orderId, orderIds)).orderBy(asc(orderItemsTable.id)),
    db.select().from(orderStatusHistoryTable).where(inArray(orderStatusHistoryTable.orderId, orderIds)).orderBy(asc(orderStatusHistoryTable.createdAt), asc(orderStatusHistoryTable.id)),
  ]);

  const itemIds = items.map((i) => i.id);
  const modifiers = itemIds.length
    ? await db.select().from(orderItemModifiersTable).where(inArray(orderItemModifiersTable.orderItemId, itemIds)).orderBy(asc(orderItemModifiersTable.id))
    : [];

  const storeMap = new Map(stores.map((s) => [s.id, s]));
  return orders.map((order) => {
    const store = storeMap.get(order.storeId);
    const orderItems = items
      .filter((i) => i.orderId === order.id)
      .map((item) => ({
        ...item,
        modifiers: modifiers.filter((m) => m.orderItemId === item.id),
      }));
    return {
      ...order,
      storeName: store?.name ?? "Store",
      storeSlug: store?.slug ?? "",
      items: orderItems,
      history: history.filter((h) => h.orderId === order.id),
      allowedNextStatuses: allowedVendorTransitions(order.status as OrderStatus),
    };
  });
}

// ---- Checkout (one parent checkout -> one order per vendor) ----

router.post("/checkout", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const fulfilmentByStoreRaw = (raw.fulfilmentByStore && typeof raw.fulfilmentByStore === "object"
    ? raw.fulfilmentByStore
    : {}) as Record<string, unknown>;
  const deliveryAddress = typeof raw.deliveryAddress === "string" ? raw.deliveryAddress.trim().slice(0, 300) : "";
  const deliveryInstructions = typeof raw.deliveryInstructions === "string" ? raw.deliveryInstructions.trim().slice(0, 300) : "";
  const paymentMethod = parsePaymentMethod(raw.paymentMethod);
  const batchWave = typeof raw.batchWave === "string" ? raw.batchWave.trim().slice(0, 80) : null;
  const checkoutKey = typeof raw.checkoutKey === "string" && /^[a-f0-9-]{36}$/i.test(raw.checkoutKey)
    ? raw.checkoutKey
    : null;
  const reference = checkoutKey
    ? `TF-${checkoutKey}`
    : `TF-${Date.now()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  const result = await db.transaction(async (tx) => {
    const [cart] = await tx.select({ id: cartsTable.id }).from(cartsTable).where(eq(cartsTable.userId, user.id)).for("update");
    if (!cart) throw new Refusal(400, "Your cart is empty");

    const [existingCheckout] = await tx.select().from(checkoutsTable).where(and(
      eq(checkoutsTable.reference, reference),
      eq(checkoutsTable.customerUserId, user.id),
    ));
    if (existingCheckout) {
      const existingOrders = await tx.select().from(ordersTable)
        .where(eq(ordersTable.checkoutId, existingCheckout.id));
      return { checkout: existingCheckout, orders: existingOrders, paymentMethod: existingCheckout.paymentMethod };
    }

    const inventoryLines = await tx.select({
      productId: cartItemsTable.productId,
      quantity: cartItemsTable.quantity,
    }).from(cartItemsTable)
      .where(eq(cartItemsTable.cartId, cart.id))
      .orderBy(asc(cartItemsTable.productId), asc(cartItemsTable.id));
    if (!inventoryLines.length) throw new Refusal(400, "Your cart is empty");
    try {
      await reserveCartInventory(inventoryLines, {
        lockProduct: async (productId) => {
          const [product] = await tx.select({
            id: productsTable.id,
            name: productsTable.name,
            stockQuantity: productsTable.stockQuantity,
          }).from(productsTable)
            .where(eq(productsTable.id, productId))
            .for("update");
          return product ?? null;
        },
        decrementIfAvailable: async (productId, quantity) => {
          const [updated] = await tx.update(productsTable).set({
            stockQuantity: sql<number>`${productsTable.stockQuantity} - ${quantity}`,
          }).where(and(
            eq(productsTable.id, productId),
            gte(productsTable.stockQuantity, quantity),
          )).returning({ id: productsTable.id });
          return Boolean(updated);
        },
      });
    } catch (error) {
      if (error instanceof InventoryReservationError) throw new Refusal(409, error.message);
      throw error;
    }

    const rows = await tx.select({
      item: cartItemsTable,
      product: productsTable,
      store: storesTable,
      payout: vendorPayoutAccountsTable,
    })
      .from(cartItemsTable)
      .innerJoin(productsTable, eq(cartItemsTable.productId, productsTable.id))
      .innerJoin(storesTable, eq(cartItemsTable.storeId, storesTable.id))
      .leftJoin(vendorPayoutAccountsTable, eq(cartItemsTable.storeId, vendorPayoutAccountsTable.storeId))
      .where(eq(cartItemsTable.cartId, cart.id))
      .orderBy(asc(cartItemsTable.storeId), asc(cartItemsTable.id));

    if (!rows.length) throw new Refusal(400, "Your cart is empty");

    const itemIds = rows.map((r) => r.item.id);
    const modRows = await tx.select({
      cartItemId: cartItemModifiersTable.cartItemId,
      groupName: modifierGroupsTable.name,
      optionName: modifierOptionsTable.name,
      priceDeltaCents: modifierOptionsTable.priceDeltaCents,
      isAvailable: modifierOptionsTable.isAvailable,
    })
      .from(cartItemModifiersTable)
      .innerJoin(modifierGroupsTable, eq(cartItemModifiersTable.groupId, modifierGroupsTable.id))
      .innerJoin(modifierOptionsTable, eq(cartItemModifiersTable.optionId, modifierOptionsTable.id))
      .where(inArray(cartItemModifiersTable.cartItemId, itemIds));

    // Validate availability & group by vendor
    const byStore = new Map<number, {
      store: typeof storesTable.$inferSelect;
      fulfilmentMethod: "collection" | "delivery";
      subtotalCents: number;
      deliveryFeeCents: number;
      commissionRateBps: number;
      commissionCents: number;
      deliveryAllocation: {
        responsibleParty: "vendor" | "delivery_partner" | "platform";
        deliveryPartnerId: number | null;
        coordinationFeeCents: number;
        recipientAmountCents: number;
      } | null;
      items: Array<{
        productId: number;
        productName: string;
        unitPriceCents: number;
        extrasCents: number;
        quantity: number;
        lineTotalCents: number;
        instructions: string | null;
        modifiers: Array<{ groupName: string; optionName: string; priceDeltaCents: number }>;
      }>;
    }>();

    for (const { item, product, store, payout } of rows) {
      if (!vendorCanSell(store, payout) || !product.isPublished || !product.isAvailable) {
        throw new Refusal(409, `"${product.name}" is no longer available`);
      }
      const itemMods = modRows.filter((m) => m.cartItemId === item.id);
      if (itemMods.some((m) => !m.isAvailable)) {
        throw new Refusal(409, `An option on "${product.name}" is no longer available`);
      }
      const unitPriceCents = product.promoPriceCents ?? product.basePriceCents;
      const extrasCents = itemMods.reduce((sum, m) => sum + m.priceDeltaCents, 0);
      const lineTotalCents = (unitPriceCents + extrasCents) * item.quantity;

      let group = byStore.get(store.id);
      if (!group) {
        const requested = fulfilmentByStoreRaw[String(store.id)];
        const fulfilmentMethod: "collection" | "delivery" = requested === "delivery"
          ? "delivery"
          : requested === "collection"
            ? "collection"
            : store.offersCollection
              ? "collection"
              : "delivery";

        if (fulfilmentMethod === "delivery" && !store.offersDelivery) {
          throw new Refusal(400, `${store.name} does not offer delivery`);
        }
        if (fulfilmentMethod === "collection" && !store.offersCollection) {
          throw new Refusal(400, `${store.name} does not offer collection`);
        }
        if (fulfilmentMethod === "delivery" && deliveryAddress.length < 5) {
          throw new Refusal(400, "Enter a delivery address for delivery orders");
        }

        group = {
          store,
          fulfilmentMethod,
          subtotalCents: 0,
          deliveryFeeCents: fulfilmentMethod === "delivery" ? store.deliveryFeeCents : 0,
          commissionRateBps: 0,
          commissionCents: 0,
          deliveryAllocation: null,
          items: [],
        };
        byStore.set(store.id, group);
      }

      group.subtotalCents += lineTotalCents;
      group.items.push({
        productId: product.id,
        productName: product.name,
        unitPriceCents,
        extrasCents,
        quantity: item.quantity,
        lineTotalCents,
        instructions: item.instructions,
        modifiers: itemMods.map(({ groupName, optionName, priceDeltaCents }) => ({
          groupName,
          optionName,
          priceDeltaCents,
        })),
      });
    }

    const vendorGroups = [...byStore.values()];
    const now = new Date();
    const [activePolicy] = await tx.select().from(financialPolicyVersionsTable).where(and(
      eq(financialPolicyVersionsTable.status, "active"),
      lte(financialPolicyVersionsTable.effectiveAt, now),
    )).limit(1);
    if (!activePolicy || activePolicy.commissionRateBps === null) {
      throw new Refusal(503, "Checkout is paused until an approved commission policy is active");
    }

    const storeIds = vendorGroups.map((group) => group.store.id);
    const overrides = await tx.select().from(vendorCommissionOverridesTable).where(and(
      eq(vendorCommissionOverridesTable.policyVersionId, activePolicy.id),
      inArray(vendorCommissionOverridesTable.storeId, storeIds),
    ));
    const overrideByStore = new Map(overrides
      .filter((override) => override.approvedBy !== null && override.effectiveAt !== null
        && override.effectiveAt.getTime() <= now.getTime()
        && override.agreementReference.trim().length > 0)
      .map((override) => [override.storeId, override.commissionRateBps]));

    const deliveryGroups = vendorGroups.filter((group) => group.fulfilmentMethod === "delivery");
    const deliveryStoreIds = deliveryGroups.map((group) => group.store.id);
    const deliveryPolicies = deliveryStoreIds.length
      ? await tx.select().from(storeDeliveryPoliciesTable)
        .where(inArray(storeDeliveryPoliciesTable.storeId, deliveryStoreIds))
      : [];
    const deliveryPolicyByStore = new Map(deliveryPolicies.map((policy) => [policy.storeId, policy]));
    const partnerIds = deliveryPolicies
      .map((policy) => policy.deliveryPartnerId)
      .filter((id): id is number => id !== null);
    const deliveryPartners = partnerIds.length
      ? await tx.select().from(deliveryPartnersTable)
        .where(inArray(deliveryPartnersTable.id, partnerIds))
      : [];
    const partnerById = new Map(deliveryPartners.map((partner) => [partner.id, partner]));

    for (const group of vendorGroups) {
      const commissionRateBps = overrideByStore.get(group.store.id) ?? activePolicy.commissionRateBps;
      group.commissionRateBps = commissionRateBps;
      group.commissionCents = Math.round(group.subtotalCents * commissionRateBps / 10000);
      if (group.fulfilmentMethod === "collection") {
        if (group.deliveryFeeCents !== 0) throw new Refusal(409, "Collection orders must have no delivery charge");
        group.deliveryAllocation = null;
        continue;
      }
      const deliveryPolicy = deliveryPolicyByStore.get(group.store.id);
      if (!deliveryPolicy) {
        throw new Refusal(409, `${group.store.name} needs an approved delivery responsibility before checkout`);
      }
      if (deliveryPolicy.responsibleParty === "delivery_partner") {
        if (deliveryPolicy.deliveryPartnerId === null || deliveryPolicy.coordinationFeeCents === null) {
          throw new Refusal(409, `${group.store.name} has no complete delivery partner fee arrangement`);
        }
        const partner = partnerById.get(deliveryPolicy.deliveryPartnerId);
        if (!partner || partner.status !== "active"
          || !partner.settlementRecipientReference?.startsWith("ACCT_")) {
          throw new Refusal(409, `${group.store.name}'s delivery partner has no supported settlement destination`);
        }
        if (deliveryPolicy.coordinationFeeCents > group.deliveryFeeCents) {
          throw new Refusal(409, `${group.store.name}'s coordination fee exceeds the delivery fee`);
        }
        group.deliveryAllocation = {
          responsibleParty: "delivery_partner",
          deliveryPartnerId: partner.id,
          coordinationFeeCents: deliveryPolicy.coordinationFeeCents,
          recipientAmountCents: group.deliveryFeeCents - deliveryPolicy.coordinationFeeCents,
        };
        continue;
      }
      if (deliveryPolicy.deliveryPartnerId !== null) {
        throw new Refusal(409, `${group.store.name} has an inconsistent delivery policy`);
      }
      group.deliveryAllocation = {
        responsibleParty: deliveryPolicy.responsibleParty,
        deliveryPartnerId: null,
        coordinationFeeCents: 0,
        recipientAmountCents: group.deliveryFeeCents,
      };
    }

    const totals = buildOrderTotals(vendorGroups.map((v) => ({
      subtotalCents: v.subtotalCents,
      deliveryFeeCents: v.deliveryFeeCents,
      fulfilmentMethod: v.fulfilmentMethod,
    })));

    const [checkout] = await tx.insert(checkoutsTable).values({
      reference,
      customerUserId: user.id,
      paymentMethod,
      subtotalCents: totals.subtotalCents,
      deliveryFeeCents: totals.deliveryFeeCents,
      totalCents: totals.totalCents,
      currency: "ZAR",
      status: "pending",
      paymentProvider: paymentMethod === "online" ? "paystack" : "pay_on_delivery",
      financialPolicyVersionId: activePolicy.id,
    }).returning();

    if (paymentMethod === "online") {
      await tx.update(cartItemsTable).set({ checkoutId: checkout!.id })
        .where(eq(cartItemsTable.cartId, cart.id));
    }

    await tx.insert(paymentsTable).values({
      checkoutId: checkout!.id,
      provider: paymentMethod === "online" ? "paystack" : "pay_on_delivery",
      providerReference: paymentMethod === "online" ? reference : `POD-${crypto.randomUUID()}`,
      amountCents: totals.totalCents,
      currency: "ZAR",
      status: "pending",
    });

    const createdOrders: Array<typeof ordersTable.$inferSelect> = [];
    for (const group of vendorGroups) {
      const orderNumber = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const [order] = await tx.insert(ordersTable).values({
        orderNumber,
        checkoutId: checkout!.id,
        storeId: group.store.id,
        customerUserId: user.id,
        paymentMethod,
        status: paymentMethod === "online" ? "pending_payment" : "received",
        fulfilmentMethod: group.fulfilmentMethod,
        deliveryAddress: group.fulfilmentMethod === "delivery" ? deliveryAddress : null,
        deliveryInstructions: group.fulfilmentMethod === "delivery" ? (deliveryInstructions || null) : null,
        batchWave: group.fulfilmentMethod === "delivery" ? batchWave : null,
        pickupPin: String(randomInt(1000, 10000)),
        subtotalCents: group.subtotalCents,
        commissionRateBps: group.commissionRateBps,
        commissionCents: group.commissionCents,
        deliveryFeeCents: group.deliveryFeeCents,
        totalCents: group.subtotalCents + group.deliveryFeeCents,
      }).returning();
      if (group.deliveryAllocation) {
        await tx.insert(orderDeliveryAllocationsTable).values({
          orderId: order!.id,
          policyVersionId: activePolicy.id,
          responsibleParty: group.deliveryAllocation.responsibleParty,
          deliveryPartnerId: group.deliveryAllocation.deliveryPartnerId,
          deliveryFeeCents: group.deliveryFeeCents,
          coordinationFeeCents: group.deliveryAllocation.coordinationFeeCents,
          recipientAmountCents: group.deliveryAllocation.recipientAmountCents,
        });
      }

      for (const item of group.items) {
        const [orderItem] = await tx.insert(orderItemsTable).values({
          orderId: order!.id,
          productId: item.productId,
          productName: item.productName,
          unitPriceCents: item.unitPriceCents,
          extrasCents: item.extrasCents,
          quantity: item.quantity,
          lineTotalCents: item.lineTotalCents,
          instructions: item.instructions,
        }).returning({ id: orderItemsTable.id });

        if (item.modifiers.length) {
          await tx.insert(orderItemModifiersTable).values(
            item.modifiers.map((m) => ({
              orderItemId: orderItem!.id,
              groupName: m.groupName,
              optionName: m.optionName,
              priceDeltaCents: m.priceDeltaCents,
            })),
          );
        }
      }

      await tx.insert(orderStatusHistoryTable).values({
        orderId: order!.id,
        status: paymentMethod === "online" ? "pending_payment" : "received",
        note: paymentMethod === "online"
          ? "Order created; awaiting verified Paystack payment confirmation"
          : "Order received; payment due on delivery",
        actorUserId: user.id,
      });
      if (group.store.ownerUserId) {
        await tx.insert(notificationsTable).values({
          userId: group.store.ownerUserId,
          type: "order_received",
          title: "New order received",
          body: `${order!.orderNumber} for ${group.store.name}`,
        });
      }
      createdOrders.push(order!);
    }

    if (paymentMethod === "pay_on_delivery") {
      await tx.delete(cartItemsTable).where(eq(cartItemsTable.cartId, cart.id));
    }
    await tx.update(cartsTable).set({ updatedAt: new Date() }).where(eq(cartsTable.id, cart.id));

    return { checkout: checkout!, orders: createdOrders, paymentMethod };
  });

  res.status(201).json({
    checkout: result.checkout,
    orders: await hydrateOrders(result.orders),
    paymentMethod: result.paymentMethod,
  });
}));

// ---- Hosted Paystack payment initialization ----

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value as Record<string, unknown> }
    : {};
}

router.post("/payments/initialize", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (!vendorPayoutOperationsEnabled()) {
    throw new Refusal(503, "Paystack split checkout is paused until settlement rules and provider confirmation are configured");
  }
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const checkoutId = parseId(raw.checkoutId);
  let callbackUrl: string;
  try {
    callbackUrl = resolvePaymentCallbackUrl(raw.callbackUrl, {
      canonicalUrl: process.env.PAYSTACK_CALLBACK_URL,
      allowedHosts: process.env.PAYSTACK_CALLBACK_ALLOWED_HOSTS,
      environment: process.env.NODE_ENV,
      allowHttpLocalDevelopment: process.env.PAYSTACK_CALLBACK_ALLOW_HTTP_DEV === "true",
    });
  } catch (error) {
    if (error instanceof CallbackUrlValidationError) {
      throw new Refusal(error.reason === "configuration" ? 503 : 400, error.message);
    }
    throw error;
  }
  const [checkout] = await db.select().from(checkoutsTable).where(and(
    eq(checkoutsTable.id, checkoutId),
    eq(checkoutsTable.customerUserId, user.id),
  ));
  if (!checkout) throw new Refusal(404, "Checkout not found");
  if (checkout.paymentMethod !== "online") throw new Refusal(400, "This checkout uses pay on delivery");
  if (checkout.status === "paid") throw new Refusal(409, "This checkout is already paid");
  if (!user.email) throw new Refusal(400, "An account email is required for Paystack");

  const [payment] = await db.select().from(paymentsTable).where(and(
    eq(paymentsTable.checkoutId, checkout.id),
    eq(paymentsTable.provider, "paystack"),
  ));
  if (!payment) throw new Refusal(404, "Paystack payment not found");
  if (payment.status === "succeeded") throw new Refusal(409, "This payment is already complete");
  if (!checkout.financialPolicyVersionId) {
    throw new Refusal(409, "This checkout has no approved financial policy snapshot");
  }
  const [policySnapshot] = await db.select().from(financialPolicyVersionsTable)
    .where(eq(financialPolicyVersionsTable.id, checkout.financialPolicyVersionId)).limit(1);
  if (!policySnapshot || policySnapshot.commissionRateBps === null || !policySnapshot.effectiveAt) {
    throw new Refusal(409, "The checkout financial policy snapshot is incomplete");
  }

  const orderRows = await db.select({
    order: ordersTable,
    store: storesTable,
    payout: vendorPayoutAccountsTable,
  })
    .from(ordersTable)
    .innerJoin(storesTable, eq(ordersTable.storeId, storesTable.id))
    .leftJoin(vendorPayoutAccountsTable, eq(ordersTable.storeId, vendorPayoutAccountsTable.storeId))
    .where(eq(ordersTable.checkoutId, checkout.id))
    .orderBy(asc(ordersTable.storeId));
  if (!orderRows.length || orderRows.some(({ store, payout }) => !vendorCanSell(store, payout))) {
    throw new Refusal(409, "Checkout is paused until every vendor has verified payout setup");
  }

  const orderIds = orderRows.map(({ order }) => order.id);
  const deliveryAllocations = await db.select().from(orderDeliveryAllocationsTable)
    .where(inArray(orderDeliveryAllocationsTable.orderId, orderIds));
  const allocationByOrder = new Map(deliveryAllocations.map((allocation) => [allocation.orderId, allocation]));
  const partnerIds = deliveryAllocations
    .map((allocation) => allocation.deliveryPartnerId)
    .filter((id): id is number => id !== null);
  const deliveryPartners = partnerIds.length
    ? await db.select().from(deliveryPartnersTable)
      .where(inArray(deliveryPartnersTable.id, partnerIds))
    : [];
  const partnerById = new Map(deliveryPartners.map((partner) => [partner.id, partner]));

  let splitResult: ReturnType<typeof calculatePolicyDrivenSplit>;
  try {
    splitResult = calculatePolicyDrivenSplit({
      reference: payment.providerReference,
      name: `TableFive checkout ${checkout.id}`,
      checkoutTotalCents: checkout.totalCents,
      orders: orderRows.map(({ order, payout }) => {
        const allocation = allocationByOrder.get(order.id);
        const deliveryPartner = allocation?.deliveryPartnerId === null || allocation?.deliveryPartnerId === undefined
          ? null
          : partnerById.get(allocation.deliveryPartnerId);
        return {
        storeId: order.storeId,
        vendorSubaccountCode: payout!.providerReference,
        foodSubtotalCents: order.subtotalCents,
        commissionRateBps: order.commissionRateBps ?? -1,
        commissionCents: order.commissionCents ?? -1,
        fulfilmentMethod: order.fulfilmentMethod,
        deliveryFeeCents: order.deliveryFeeCents,
        deliveryAllocation: allocation ? {
          responsibleParty: allocation.responsibleParty,
          deliveryPartnerSubaccountCode: deliveryPartner?.status === "active"
            ? deliveryPartner.settlementRecipientReference
            : null,
          deliveryFeeCents: allocation.deliveryFeeCents,
          coordinationFeeCents: allocation.coordinationFeeCents,
          recipientAmountCents: allocation.recipientAmountCents,
        } : null,
        };
      }),
    });
  } catch {
    throw new Refusal(409, "A supported, reconciling split is not configured for this checkout");
  }
  const splitTotal = splitResult.split.subaccounts.reduce((sum, item) => sum + item.share, 0)
    + splitResult.platformCommissionCents
    + splitResult.platformDeliveryFeesCents
    + splitResult.platformCoordinationFeesCents
    + splitResult.serviceFeeCents;
  if (splitTotal !== checkout.totalCents) {
    throw new Refusal(409, "The vendor split does not reconcile to the checkout total");
  }

  const settlementRecord = {
    model: "subaccount_split",
    policyVersionId: policySnapshot.id,
    policyCommissionRateBps: policySnapshot.commissionRateBps,
    policyEffectiveAt: policySnapshot.effectiveAt.toISOString(),
    platformCommissionCents: splitResult.platformCommissionCents,
    platformDeliveryFeesCents: splitResult.platformDeliveryFeesCents,
    platformCoordinationFeesCents: splitResult.platformCoordinationFeesCents,
    serviceFeeCents: splitResult.serviceFeeCents,
    shares: splitResult.orderShares.map((share) => ({
      storeId: share.storeId,
      vendorShareCents: share.vendorShareCents,
      commissionCents: share.commissionCents,
      deliveryRecipientAmountCents: share.deliveryRecipientAmountCents,
      deliveryResponsibleParty: share.deliveryResponsibleParty,
      deliveryPartnerShareCents: share.deliveryPartnerShareCents,
      coordinationFeeCents: share.coordinationFeeCents,
    })),
    providerSubaccountShares: splitResult.split.subaccounts,
  };

  const claim = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(paymentsTable)
      .where(eq(paymentsTable.id, payment.id)).for("update");
    if (!locked || locked.status !== "pending") {
      throw new Refusal(409, "This payment is no longer pending");
    }
    const metadata = jsonObject(locked.eventMetadata);
    const initialization = jsonObject(metadata.initialization);
    if (initialization.status === "ready" && typeof initialization.authorizationUrl === "string") {
      return { kind: "ready" as const, authorizationUrl: initialization.authorizationUrl };
    }
    if (initialization.status === "initializing" || initialization.status === "indeterminate") {
      throw new Refusal(409, "Payment initialization needs provider reconciliation before retrying");
    }
    await tx.update(paymentsTable).set({
      eventMetadata: {
        ...metadata,
        initialization: {
          status: "initializing",
          startedAt: new Date().toISOString(),
          settlement: settlementRecord,
        },
      },
      updatedAt: new Date(),
    }).where(eq(paymentsTable.id, locked.id));
    return { kind: "start" as const };
  });
  if (claim.kind === "ready") {
    res.json({ authorizationUrl: claim.authorizationUrl, reference: payment.providerReference });
    return;
  }

  try {
    const initialization = await initializePaystackTransaction({
      amountCents: checkout.totalCents,
      reference: payment.providerReference,
      email: user.email,
      callbackUrl,
      split: splitResult.split,
    });
    await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(paymentsTable)
        .where(eq(paymentsTable.id, payment.id)).for("update");
      if (!locked) throw new Refusal(404, "Paystack payment not found");
      const metadata = jsonObject(locked.eventMetadata);
      const previousInitialization = jsonObject(metadata.initialization);
      await tx.update(paymentsTable).set({
        eventMetadata: {
          ...metadata,
          initialization: {
            ...previousInitialization,
            status: "ready",
            authorizationUrl: initialization.authorizationUrl,
            reference: initialization.reference,
          },
        },
        updatedAt: new Date(),
      }).where(eq(paymentsTable.id, locked.id));
    });
    res.json({
      authorizationUrl: initialization.authorizationUrl,
      reference: initialization.reference,
    });
  } catch (error) {
    await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(paymentsTable)
        .where(eq(paymentsTable.id, payment.id)).for("update");
      if (!locked) return;
      const metadata = jsonObject(locked.eventMetadata);
      const previousInitialization = jsonObject(metadata.initialization);
      if (previousInitialization.status !== "ready") {
        await tx.update(paymentsTable).set({
          eventMetadata: {
            ...metadata,
            initialization: { ...previousInitialization, status: "indeterminate" },
          },
          updatedAt: new Date(),
        }).where(eq(paymentsTable.id, locked.id));
      }
    });
    if (error instanceof PaymentInitializationError) {
      throw new Refusal(503, error.message);
    }
    throw error;
  }
}));

// ---- Customer order history ----

router.get("/orders", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  const rows = await db.select().from(ordersTable)
    .where(eq(ordersTable.customerUserId, user.id))
    .orderBy(desc(ordersTable.createdAt), desc(ordersTable.id));
  res.json(await hydrateOrders(rows));
}));

router.get("/orders/:id", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const orderId = parseId(req.params.id);
  const [order] = await db.select().from(ordersTable)
    .where(and(eq(ordersTable.id, orderId), eq(ordersTable.customerUserId, user.id)));
  if (!order) throw new Refusal(404, "Order not found");
  const [hydrated] = await hydrateOrders([order]);
  res.json(hydrated);
}));

router.post("/orders/:id/reorder", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const orderId = parseId(req.params.id);
  const result = await db.transaction(async (tx) => {
    const [order] = await tx.select().from(ordersTable)
      .where(and(eq(ordersTable.id, orderId), eq(ordersTable.customerUserId, user.id))).for("update");
    if (!order) throw new Refusal(404, "Order not found");

    let [cart] = await tx.select().from(cartsTable).where(eq(cartsTable.userId, user.id)).for("update");
    if (!cart) {
      [cart] = await tx.insert(cartsTable).values({ userId: user.id }).returning();
    }

    const items = await tx.select().from(orderItemsTable)
      .where(eq(orderItemsTable.orderId, order.id)).orderBy(asc(orderItemsTable.id));
    const lines: Array<{ productId: number; name: string; quantity: number; status: "added" | "unavailable" }> = [];
    const reorderConfigurations = new Map<string, {
      productId: number;
      storeId: number;
      name: string;
      quantity: number;
      instructions: string | null;
      modifiers: Array<{ groupId: number; optionId: number }>;
    }>();

    for (const historicalItem of items) {
      if (historicalItem.productId === null) {
        lines.push({ productId: 0, name: historicalItem.productName, quantity: historicalItem.quantity, status: "unavailable" });
        continue;
      }
      const [found] = await tx.select({ product: productsTable, store: storesTable, payout: vendorPayoutAccountsTable })
        .from(productsTable)
        .innerJoin(storesTable, eq(productsTable.storeId, storesTable.id))
        .leftJoin(vendorPayoutAccountsTable, eq(productsTable.storeId, vendorPayoutAccountsTable.storeId))
        .where(eq(productsTable.id, historicalItem.productId)).for("update");
      const quantity = Math.min(historicalItem.quantity, 20);
      if (!found || !found.product.isPublished || !found.product.isAvailable
        || !vendorCanSell(found.store, found.payout)) {
        lines.push({ productId: historicalItem.productId, name: historicalItem.productName, quantity, status: "unavailable" });
        continue;
      }
      if (!reorderLineAvailable({
        isPublished: found.product.isPublished,
        isAvailable: found.product.isAvailable,
        canSell: vendorCanSell(found.store, found.payout),
        stockQuantity: found.product.stockQuantity,
        requestedQuantity: quantity,
      })) {
        lines.push({ productId: historicalItem.productId, name: historicalItem.productName, quantity, status: "unavailable" });
        continue;
      }

      const historicalModifiers = await tx.select().from(orderItemModifiersTable)
        .where(eq(orderItemModifiersTable.orderItemId, historicalItem.id));
      const assignedLinks = await tx.select({ groupId: productModifierGroupsTable.groupId })
        .from(productModifierGroupsTable)
        .innerJoin(modifierGroupsTable, and(
          eq(productModifierGroupsTable.groupId, modifierGroupsTable.id),
          eq(modifierGroupsTable.storeId, found.store.id),
          eq(modifierGroupsTable.isActive, true),
        ))
        .where(eq(productModifierGroupsTable.productId, found.product.id));
      const groups = assignedLinks.length
        ? await tx.select().from(modifierGroupsTable)
          .where(inArray(modifierGroupsTable.id, assignedLinks.map((link) => link.groupId)))
        : [];
      const options = groups.length
        ? await tx.select().from(modifierOptionsTable)
          .where(inArray(modifierOptionsTable.groupId, groups.map((group) => group.id)))
        : [];

      let modifiersUnavailable = false;
      const resolvedModifiers: Array<{ groupId: number; optionId: number }> = [];
      const assignedGroupDetails = groups.map((group) => ({
        id: group.id,
        name: group.name,
        isActive: group.isActive,
        options: options.filter((option) => option.groupId === group.id),
      }));
      for (const historicalModifier of historicalModifiers) {
        const resolved = resolveHistoricalModifier({
          groupName: historicalModifier.groupName,
          optionName: historicalModifier.optionName,
          assignedGroups: assignedGroupDetails,
        });
        if (!resolved) {
          modifiersUnavailable = true;
          break;
        }
        resolvedModifiers.push(resolved);
      }
      if (modifiersUnavailable) {
        lines.push({ productId: historicalItem.productId, name: historicalItem.productName, quantity, status: "unavailable" });
        continue;
      }

      const configuration = {
        productId: found.product.id,
        instructions: normalizeReorderInstructions(historicalItem.instructions),
        modifiers: resolvedModifiers,
      };
      const key = reorderConfigurationKey(configuration);
      const existing = reorderConfigurations.get(key);
      if (existing) {
        existing.quantity = mergeReorderQuantity(existing.quantity, quantity);
      } else {
        reorderConfigurations.set(key, {
          productId: found.product.id,
          storeId: found.store.id,
          name: found.product.name,
          quantity,
          instructions: configuration.instructions,
          modifiers: resolvedModifiers,
        });
      }
    }

    const existingCartItems = await tx.select().from(cartItemsTable)
      .where(eq(cartItemsTable.cartId, cart!.id));
    const existingModifierRows = existingCartItems.length
      ? await tx.select().from(cartItemModifiersTable)
        .where(inArray(cartItemModifiersTable.cartItemId, existingCartItems.map((item) => item.id)))
      : [];

    for (const line of reorderConfigurations.values()) {
      const matchingCartItems = existingCartItems.filter((item) =>
        item.productId === line.productId
        && normalizeReorderInstructions(item.instructions) === line.instructions);
      const matchingLine = matchingCartItems.find((item) => {
        const itemModifierIds = existingModifierRows
          .filter((modifier) => modifier.cartItemId === item.id)
          .map((modifier) => `${modifier.groupId}:${modifier.optionId}`)
          .sort();
        const lineModifierIds = line.modifiers
          .map((modifier) => `${modifier.groupId}:${modifier.optionId}`)
          .sort();
        return itemModifierIds.join(",") === lineModifierIds.join(",");
      });

      const nextQuantity = matchingLine
        ? mergeReorderQuantity(matchingLine.quantity, line.quantity)
        : line.quantity;
      const [lockedProduct] = await tx.select({ stockQuantity: productsTable.stockQuantity })
        .from(productsTable).where(eq(productsTable.id, line.productId)).for("update");
      const cartQuantityForProduct = existingCartItems
        .filter((item) => item.productId === line.productId)
        .reduce((sum, item) => sum + item.quantity, 0);
      const otherCartQuantity = matchingLine
        ? cartQuantityForProduct - matchingLine.quantity
        : cartQuantityForProduct;
      if (lockedProduct?.stockQuantity !== null
        && lockedProduct?.stockQuantity !== undefined
        && lockedProduct.stockQuantity < otherCartQuantity + nextQuantity) {
        lines.push({ productId: line.productId, name: line.name, quantity: line.quantity, status: "unavailable" });
        continue;
      }

      if (matchingLine) {
        await tx.update(cartItemsTable).set({
          quantity: nextQuantity,
          updatedAt: new Date(),
        }).where(eq(cartItemsTable.id, matchingLine.id));
      } else {
        const [item] = await tx.insert(cartItemsTable).values({
          cartId: cart!.id,
          storeId: line.storeId,
          productId: line.productId,
          quantity: nextQuantity,
          instructions: line.instructions,
        }).returning({ id: cartItemsTable.id });
        if (line.modifiers.length) {
          await tx.insert(cartItemModifiersTable).values(
            line.modifiers.map((modifier) => ({
              cartItemId: item!.id,
              groupId: modifier.groupId,
              optionId: modifier.optionId,
            })),
          );
        }
      }
      lines.push({ productId: line.productId, name: line.name, quantity: nextQuantity, status: "added" });
    }
    await tx.update(cartsTable).set({ updatedAt: new Date() }).where(eq(cartsTable.id, cart!.id));
    return lines;
  });
  res.json({
    lines: result,
    note: "Reorder preserves stored modifier selections and instructions and never guesses unavailable modifiers.",
  });
}));

// ---- Vendor order queue ----

router.get("/vendor/orders", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const stores = await db.select().from(storesTable).where(eq(storesTable.ownerUserId, user.id)).orderBy(asc(storesTable.id));
  const store = stores.find((s) => s.status === "approved");
  if (!store) throw new Refusal(403, "Approved vendor store required");

  const rows = await db.select().from(ordersTable)
    .where(eq(ordersTable.storeId, store.id))
    .orderBy(desc(ordersTable.createdAt), desc(ordersTable.id));
  res.json(await hydrateOrders(rows));
}));

router.patch("/vendor/orders/:id/status", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const orderId = parseId(req.params.id);
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const nextStatus = raw.status as OrderStatus;
  const note = typeof raw.note === "string" ? raw.note.trim().slice(0, 300) : "";

  const stores = await db.select().from(storesTable).where(eq(storesTable.ownerUserId, user.id)).orderBy(asc(storesTable.id));
  const store = stores.find((s) => s.status === "approved");
  if (!store) throw new Refusal(403, "Approved vendor store required");

  const updated = await db.transaction(async (tx) => {
    const [order] = await tx.select().from(ordersTable)
      .where(and(eq(ordersTable.id, orderId), eq(ordersTable.storeId, store.id)))
      .for("update");
    if (!order) return null;
    if (!canVendorTransition(order.status as OrderStatus, nextStatus)) {
      throw new Refusal(409, `Cannot move order from ${order.status} to ${nextStatus}`);
    }
    const updates: Partial<typeof ordersTable.$inferInsert> = { status: nextStatus, updatedAt: new Date() };
    if (nextStatus === "ready_for_collection" && !order.pickupPin) {
      updates.pickupPin = String(randomInt(1000, 10000));
    }
    if (nextStatus === "out_for_delivery" && (raw.runnerName !== undefined || raw.runnerPhone !== undefined)) {
      const runnerName = typeof raw.runnerName === "string" ? raw.runnerName.trim().slice(0, 80) : "";
      const runnerPhone = typeof raw.runnerPhone === "string" ? raw.runnerPhone.trim() : "";
      if (runnerPhone && !/^\+[1-9]\d{7,14}$/.test(runnerPhone)) {
        throw new Refusal(400, "Runner phone must be an international-format number");
      }
      updates.runnerName = runnerName || null;
      updates.runnerPhone = runnerPhone || null;
    }
    const [after] = await tx.update(ordersTable).set(updates)
      .where(eq(ordersTable.id, order.id)).returning();
    if (after?.paymentMethod === "pay_on_delivery" && (nextStatus === "delivered" || nextStatus === "completed")) {
      const checkoutOrders = await tx.select({ status: ordersTable.status }).from(ordersTable)
        .where(eq(ordersTable.checkoutId, after.checkoutId));
      const allDelivered = checkoutOrders.length > 0 && checkoutOrders.every((item) =>
        item.status === "delivered" || item.status === "completed");
      if (allDelivered) {
        await tx.update(paymentsTable).set({ status: "succeeded", updatedAt: new Date() })
          .where(eq(paymentsTable.checkoutId, after.checkoutId));
        await tx.update(checkoutsTable).set({ status: "paid", updatedAt: new Date() })
          .where(eq(checkoutsTable.id, after.checkoutId));
      }
    }
    await tx.insert(orderStatusHistoryTable).values({
      orderId: order.id,
      status: nextStatus,
      note: note || null,
      actorUserId: user.id,
    });
    if (nextStatus === "cancelled" && shouldRestoreStock(order.status, "vendor_cancellation")) {
      const orderItems = await tx.select().from(orderItemsTable)
        .where(eq(orderItemsTable.orderId, order.id));
      for (const item of orderItems) {
        if (item.productId === null) continue;
        const [lockedProduct] = await tx.select().from(productsTable)
          .where(eq(productsTable.id, item.productId)).for("update");
        if (lockedProduct?.stockQuantity !== null && lockedProduct?.stockQuantity !== undefined) {
          await tx.update(productsTable)
            .set({ stockQuantity: lockedProduct.stockQuantity + item.quantity })
            .where(eq(productsTable.id, item.productId));
        }
      }
    }
    await tx.insert(notificationsTable).values({
      userId: order.customerUserId,
      type: "order_status",
      title: "Order status updated",
      body: `${order.orderNumber} is now ${nextStatus.replaceAll("_", " ")}`,
    });
    return after!;
  });
  if (!updated) throw new Refusal(404, "Order not found");
  const [hydrated] = await hydrateOrders([updated]);
  res.json(hydrated);
}));

// ---- Admin global order monitoring ----

router.get("/admin/orders", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db.select().from(ordersTable)
    .orderBy(desc(ordersTable.createdAt), desc(ordersTable.id))
    .limit(200);
  res.json(await hydrateOrders(rows));
});

// ---- Verified payment webhook (idempotent) ----

router.post("/payments/webhooks/:provider", withRefusal(async (req, res): Promise<void> => {
  const adapter = getPaymentAdapter(String(req.params.provider));
  if (!adapter) {
    res.status(404).json({ error: "Unknown payment provider" });
    return;
  }
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody) {
    res.status(400).json({ error: "Missing raw body" });
    return;
  }
  const event = adapter.verifyWebhook(rawBody, req.headers);
  if (!event) {
    res.status(401).json({ error: "Invalid webhook signature or payload" });
    return;
  }

  await db.transaction(async (tx) => {
    const [payment] = await tx.select().from(paymentsTable).where(and(
      eq(paymentsTable.providerReference, event.reference),
      eq(paymentsTable.provider, event.provider),
    )).for("update");
    if (!payment) return;
    const [checkout] = await tx.select().from(checkoutsTable)
      .where(eq(checkoutsTable.id, payment.checkoutId)).for("update");
    if (!checkout || checkout.paymentMethod !== "online") {
      throw new Refusal(400, "Payment does not belong to an online checkout");
    }
    if (shouldIgnorePaymentEvent(payment.status, event.status)) return;
    if (event.status === "succeeded" && (
      event.amountCents !== payment.amountCents || event.currency !== payment.currency
    )) {
      throw new Refusal(400, "Paystack amount or currency does not match the checkout");
    }

    if (event.status === "refunded") {
      const previousMetadata = jsonObject(payment.eventMetadata);
      const eventHash = createHash("sha256").update(rawBody).digest("hex");
      const providerMetadata = {
        status: event.status,
        reference: event.reference,
        amountCents: event.amountCents,
        currency: event.currency,
        receivedAt: new Date().toISOString(),
        details: event.metadata,
        eventHash,
      };

      const priorRefundEvent = await tx.select({ id: refundTransactionsTable.id })
        .from(refundTransactionsTable)
        .where(eq(refundTransactionsTable.providerEventHash, eventHash))
        .limit(1);
      if (priorRefundEvent.length) return;

      const recordReconciliation = async (reason: string) => {
        const priorEvent = jsonObject(previousMetadata.lastProviderEvent);
        const previousReconciliation = jsonObject(previousMetadata.reconciliation);
        if (previousReconciliation.required === true && priorEvent.eventHash === eventHash) return;
        await tx.update(paymentsTable).set({
          eventMetadata: {
            ...previousMetadata,
            lastProviderEvent: providerMetadata,
            reconciliation: { required: true, reason, recordedAt: new Date().toISOString() },
          },
          updatedAt: new Date(),
        }).where(eq(paymentsTable.id, payment.id));
        await tx.insert(auditLogsTable).values({
          actorUserId: checkout.customerUserId,
          action: "payment.refund_reconciliation_required",
          detail: `Manual review required for checkout ${payment.checkoutId}`,
        });
      };

      if (payment.status !== "succeeded" || !Number.isInteger(event.amountCents)
        || (event.amountCents ?? 0) < 1 || event.currency !== payment.currency) {
        await recordReconciliation("refund_event_does_not_match_confirmed_payment");
        return;
      }
      const candidates = await tx.select().from(refundTransactionsTable).where(and(
        eq(refundTransactionsTable.paymentId, payment.id),
        eq(refundTransactionsTable.provider, event.provider),
        eq(refundTransactionsTable.status, "pending"),
        eq(refundTransactionsTable.amountCents, event.amountCents!),
      )).for("update");
      const resolution = selectUniqueRefundCandidate(candidates, event.amountCents!);
      if (resolution.kind !== "matched") {
        await recordReconciliation(resolution.kind === "unmatched"
          ? "provider_refund_has_no_matching_authorized_case"
          : "provider_refund_matches_multiple_cases");
        return;
      }

      const refundTransaction = resolution.candidate;
      const [refundCase] = await tx.select().from(refundCasesTable)
        .where(eq(refundCasesTable.id, refundTransaction.caseId)).for("update");
      const [order] = refundCase
        ? await tx.select().from(ordersTable).where(eq(ordersTable.id, refundCase.orderId)).for("update")
        : [];
      if (
        !refundCase || !order
        || refundCase.status !== "refund_pending"
        || refundCase.approvedAmountCents !== refundTransaction.amountCents
        || refundCase.responsibility === "unresolved"
        || !refundCase.decidedBy
      ) {
        await tx.update(refundTransactionsTable).set({
          status: "needs_reconciliation",
          providerEventHash: eventHash,
          updatedAt: new Date(),
        }).where(eq(refundTransactionsTable.id, refundTransaction.id));
        await recordReconciliation("authorized_refund_case_snapshot_does_not_match");
        return;
      }

      const [allocation] = await tx.select().from(orderDeliveryAllocationsTable)
        .where(eq(orderDeliveryAllocationsTable.orderId, order.id)).limit(1);
      const adjustmentType = refundAdjustmentType(refundCase.responsibility);
      if (!adjustmentType) {
        await tx.update(refundTransactionsTable).set({
          status: "needs_reconciliation",
          providerEventHash: eventHash,
          updatedAt: new Date(),
        }).where(eq(refundTransactionsTable.id, refundTransaction.id));
        await recordReconciliation("refund_responsibility_has_no_supported_ledger_classification");
        return;
      }
      if (refundCase.responsibility === "delivery_partner" && !allocation?.deliveryPartnerId) {
        await tx.update(refundTransactionsTable).set({
          status: "needs_reconciliation",
          providerEventHash: eventHash,
          updatedAt: new Date(),
        }).where(eq(refundTransactionsTable.id, refundTransaction.id));
        await recordReconciliation("delivery_partner_refund_has_no_order_recipient_snapshot");
        return;
      }

      await tx.update(refundTransactionsTable).set({
        status: "succeeded",
        providerEventHash: eventHash,
        confirmedAt: new Date(),
        updatedAt: new Date(),
      }).where(eq(refundTransactionsTable.id, refundTransaction.id));
      await tx.update(refundCasesTable).set({
        status: "refunded",
        updatedAt: new Date(),
      }).where(eq(refundCasesTable.id, refundCase.id));
      await tx.insert(financialAdjustmentsTable).values({
        caseId: refundCase.id,
        orderId: order.id,
        paymentId: payment.id,
        storeId: order.storeId,
        deliveryPartnerId: refundCase.responsibility === "delivery_partner"
          ? allocation!.deliveryPartnerId
          : null,
        refundTransactionId: refundTransaction.id,
        adjustmentType,
        amountCents: refundTransaction.amountCents,
        reason: refundCase.decisionNote ?? "Administrator-approved provider refund confirmed",
        idempotencyKey: `refund-confirmed:${refundTransaction.id}:${adjustmentType}`,
        actorUserId: refundCase.decidedBy,
      });
      await tx.insert(refundCaseEventsTable).values({
        caseId: refundCase.id,
        actorUserId: null,
        eventType: "provider_refund_confirmed",
        detail: {
          refundTransactionId: refundTransaction.id,
          amountCents: refundTransaction.amountCents,
          providerReference: event.reference,
          eventHash,
        },
      });

      const successfulPaymentRefunds = await tx.select().from(refundTransactionsTable).where(and(
        eq(refundTransactionsTable.paymentId, payment.id),
        eq(refundTransactionsTable.status, "succeeded"),
      ));
      const totalPaymentRefunded = successfulPaymentRefunds.reduce((sum, item) => sum + item.amountCents, 0);
      const paymentFullyRefunded = totalPaymentRefunded >= payment.amountCents;
      const previousReconciliation = jsonObject(previousMetadata.reconciliation);
      await tx.update(paymentsTable).set({
        status: paymentFullyRefunded ? "refunded" : "succeeded",
        eventMetadata: {
          ...previousMetadata,
          lastProviderEvent: providerMetadata,
          reconciliation: previousReconciliation.required === true
            ? previousReconciliation
            : { required: false, recordedAt: new Date().toISOString() },
        },
        updatedAt: new Date(),
      }).where(eq(paymentsTable.id, payment.id));
      if (paymentFullyRefunded) {
        await tx.update(checkoutsTable).set({ status: "cancelled", updatedAt: new Date() })
          .where(eq(checkoutsTable.id, payment.checkoutId));
      }

      const orderCases = await tx.select({ id: refundCasesTable.id }).from(refundCasesTable)
        .where(eq(refundCasesTable.orderId, order.id));
      const orderCaseIds = orderCases.map((item) => item.id);
      const successfulOrderRefunds = orderCaseIds.length
        ? await tx.select().from(refundTransactionsTable).where(and(
          inArray(refundTransactionsTable.caseId, orderCaseIds),
          eq(refundTransactionsTable.status, "succeeded"),
        ))
        : [];
      const totalOrderRefunded = successfulOrderRefunds.reduce((sum, item) => sum + item.amountCents, 0);
      if (totalOrderRefunded >= order.totalCents && order.status !== "refunded") {
        if (shouldRestoreRefundStock({
          orderStatus: order.status,
          refundResolution: { kind: "full" },
        })) {
          const refundedItems = await tx.select().from(orderItemsTable)
            .where(eq(orderItemsTable.orderId, order.id));
          for (const item of refundedItems) {
            if (item.productId === null) continue;
            const [lockedProduct] = await tx.select().from(productsTable)
              .where(eq(productsTable.id, item.productId)).for("update");
            if (lockedProduct?.stockQuantity !== null && lockedProduct?.stockQuantity !== undefined) {
              await tx.update(productsTable)
                .set({ stockQuantity: lockedProduct.stockQuantity + item.quantity })
                .where(eq(productsTable.id, item.productId));
            }
          }
        }
        await tx.update(ordersTable).set({ status: "refunded", updatedAt: new Date() })
          .where(eq(ordersTable.id, order.id));
        await tx.insert(orderStatusHistoryTable).values({
          orderId: order.id,
          status: "refunded",
          note: "Provider confirmed refunds equal this vendor order total",
          actorUserId: null,
        });
      }
      await tx.insert(auditLogsTable).values({
        actorUserId: refundCase.decidedBy,
        action: "refund.provider_confirmed",
        detail: `Case ${refundCase.id}; refund transaction ${refundTransaction.id}`,
      });
      return;
    }

    const previousMetadata = jsonObject(payment.eventMetadata);
    await tx.update(paymentsTable).set({
      status: event.status,
      eventMetadata: {
        ...previousMetadata,
        lastProviderEvent: {
          status: event.status,
          reference: event.reference,
          amountCents: event.amountCents,
          currency: event.currency,
          receivedAt: new Date().toISOString(),
          details: event.metadata,
        },
      },
      updatedAt: new Date(),
    }).where(eq(paymentsTable.id, payment.id));

    if (event.status === "failed") {
      await tx.update(checkoutsTable).set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(checkoutsTable.id, payment.checkoutId));
      const failedOrders = await tx.select().from(ordersTable)
        .where(eq(ordersTable.checkoutId, payment.checkoutId)).for("update");
      for (const order of failedOrders) {
        if (order.status === "cancelled" || order.status === "refunded") continue;
        if (shouldRestoreStock(order.status, "payment_failure")) {
          const failedItems = await tx.select().from(orderItemsTable)
            .where(eq(orderItemsTable.orderId, order.id));
          for (const item of failedItems) {
            if (item.productId === null) continue;
            const [lockedProduct] = await tx.select().from(productsTable)
              .where(eq(productsTable.id, item.productId)).for("update");
            if (lockedProduct?.stockQuantity !== null && lockedProduct?.stockQuantity !== undefined) {
              await tx.update(productsTable)
                .set({ stockQuantity: lockedProduct.stockQuantity + item.quantity })
                .where(eq(productsTable.id, item.productId));
            }
          }
        }
        await tx.update(ordersTable).set({ status: "cancelled", updatedAt: new Date() })
          .where(eq(ordersTable.id, order.id));
        await tx.insert(orderStatusHistoryTable).values({
          orderId: order.id,
          status: "cancelled",
          note: "Online payment failed",
          actorUserId: null,
        });
      }
    }

    if (event.status === "succeeded") {
      await tx.update(checkoutsTable).set({ status: "paid", updatedAt: new Date() })
        .where(eq(checkoutsTable.id, payment.checkoutId));
      const orders = await tx.select().from(ordersTable)
        .where(eq(ordersTable.checkoutId, payment.checkoutId));
      for (const order of orders) {
        if (order.status === "pending_payment") {
          await tx.update(ordersTable).set({ status: "payment_confirmed", updatedAt: new Date() })
            .where(eq(ordersTable.id, order.id));
          await tx.insert(orderStatusHistoryTable).values({
            orderId: order.id,
            status: "payment_confirmed",
            note: `Payment verified via ${event.provider}`,
            actorUserId: null,
          });
        }
      }

      const [cart] = await tx.select({ id: cartsTable.id }).from(cartsTable)
        .where(eq(cartsTable.userId, checkout.customerUserId));
      if (cart) await tx.delete(cartItemsTable).where(and(
        eq(cartItemsTable.cartId, cart.id),
        eq(cartItemsTable.checkoutId, payment.checkoutId),
      ));
      await tx.insert(auditLogsTable).values({
        actorUserId: checkout.customerUserId,
        action: "payment.confirmed",
        detail: `${event.provider} reference ${event.reference}`,
      });
    }
  });

  res.json({ received: true });
}));

export default router;
