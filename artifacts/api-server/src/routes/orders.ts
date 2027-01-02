import { createHash, randomInt, randomUUID } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import {
  ConfirmVendorDirectTransferResponse,
  CreateCheckoutBody,
  CreateCheckoutResponse,
  GetCustomerOrderResponse,
  ListCustomerOrdersResponse,
  ListVendorOrdersResponse,
  UpdateVendorOrderStatusBody,
  UpdateVendorOrderStatusResponse,
} from "@workspace/api-zod";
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
  storeDeliveryRuleVersionsTable,
  storeDeliveryWindowsTable,
  storeDeliveryPoliciesTable,
  vendorCommissionOverridesTable,
  vendorPayoutAccountsTable,
  vendorDirectTransferAccountsTable,
  vendorOrderTransfersTable,
  notificationsTable,
} from "@workspace/db";
import { allowedVendorTransitions, buildOrderTotals, canVendorTransition, type OrderStatus } from "../lib/orderPolicy";
import {
  InventoryReservationError,
  reserveCartInventory,
  shouldRestoreRefundStock,
  shouldRestoreStock,
} from "../lib/inventoryPolicy";
import { CallbackUrlValidationError, resolvePaymentCallbackUrl } from "../lib/callbackUrl";
import { storeCanAcceptMarketplaceOrders, vendorCanSell } from "../lib/vendorPayoutPolicy";
import {
  canAcceptManualTransfer,
  directTransferFeatureEnabled,
  directTransferVendorDeliveryEnabled,
  manualTransferAmount,
  manualTransferCheckoutState,
} from "../lib/manualTransferPolicy";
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
import { requireAdmin, requireUser, type AppUser } from "../middlewares/auth";
import { deliveryRulesFeatureEnabled, quoteDelivery } from "../lib/deliveryRulePolicy";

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

type PaymentMethod = "online" | "pay_on_delivery" | "bank_transfer";

function parsePaymentMethod(value: unknown): PaymentMethod {
  if (value === undefined) return "online";
  if (value === "online" || value === "pay_on_delivery" || value === "bank_transfer") return value;
  throw new Refusal(400, "Choose a supported payment method");
}

async function hydrateOrders(
  orders: Array<typeof ordersTable.$inferSelect>,
  options: { includeTransferInstructions?: boolean } = {},
) {
  if (!orders.length) return [];
  const orderIds = orders.map((o) => o.id);
  const storeIds = [...new Set(orders.map((o) => o.storeId))];

  const [stores, items, history, transfers] = await Promise.all([
    db.select({ id: storesTable.id, name: storesTable.name, slug: storesTable.slug })
      .from(storesTable).where(inArray(storesTable.id, storeIds)),
    db.select().from(orderItemsTable).where(inArray(orderItemsTable.orderId, orderIds)).orderBy(asc(orderItemsTable.id)),
    db.select().from(orderStatusHistoryTable).where(inArray(orderStatusHistoryTable.orderId, orderIds)).orderBy(asc(orderStatusHistoryTable.createdAt), asc(orderStatusHistoryTable.id)),
    orders.some((order) => order.paymentMethod === "bank_transfer")
      ? db.select({
          transfer: vendorOrderTransfersTable,
          account: vendorDirectTransferAccountsTable,
        }).from(vendorOrderTransfersTable)
        .innerJoin(vendorDirectTransferAccountsTable, eq(vendorOrderTransfersTable.accountId, vendorDirectTransferAccountsTable.id))
        .where(inArray(vendorOrderTransfersTable.orderId, orderIds))
      : Promise.resolve([]),
  ]);

  const itemIds = items.map((i) => i.id);
  const modifiers = itemIds.length
    ? await db.select().from(orderItemModifiersTable).where(inArray(orderItemModifiersTable.orderItemId, itemIds)).orderBy(asc(orderItemModifiersTable.id))
    : [];

  const storeMap = new Map(stores.map((s) => [s.id, s]));
  const transferByOrder = new Map(transfers.map(({ transfer, account }) => [transfer.orderId, { transfer, account }]));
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
      allowedNextStatuses: allowedVendorTransitions(order.status as OrderStatus, order.paymentMethod),
      bankTransfer: transferByOrder.has(order.id)
        ? (() => {
            const { transfer, account } = transferByOrder.get(order.id)!;
            return {
              reference: transfer.reference,
              amountCents: transfer.amountCents,
              status: transfer.status,
              confirmedAt: transfer.confirmedAt,
              cancellationReason: transfer.cancellationReason,
              instructions: options.includeTransferInstructions
                && transfer.status === "pending"
                && account.status === "approved"
                ? {
                    bankName: account.bankName,
                    accountHolderName: account.accountHolderName,
                    accountNumber: account.accountNumber,
                    accountType: account.accountType,
                    branchCode: account.branchCode,
                  }
                : null,
            };
          })()
        : null,
    };
  });
}

// ---- Checkout (one parent checkout -> one order per vendor) ----

router.post("/checkout", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const parsedInput = CreateCheckoutBody.safeParse(req.body);
  if (!parsedInput.success) throw new Refusal(400, "Check the checkout details");
  const input = parsedInput.data;
  const fulfilmentByStoreRaw = (input.fulfilmentByStore && typeof input.fulfilmentByStore === "object"
    ? input.fulfilmentByStore
    : {}) as Record<string, unknown>;
  const deliveryAddress = typeof input.deliveryAddress === "string" ? input.deliveryAddress.trim().slice(0, 300) : "";
  const deliveryLatitude = input.deliveryLatitude ?? null;
  const deliveryLongitude = input.deliveryLongitude ?? null;
  if ((deliveryLatitude === null) !== (deliveryLongitude === null)) {
    throw new Refusal(400, "Share both delivery coordinates or neither");
  }
  const deliveryInstructions = typeof input.deliveryInstructions === "string" ? input.deliveryInstructions.trim().slice(0, 300) : "";
  const paymentMethod = parsePaymentMethod(input.paymentMethod);
  const batchWave = typeof input.batchWave === "string" ? input.batchWave.trim().slice(0, 80) : null;
  const checkoutKey = input.checkoutKey;
  const reference = `TF-${checkoutKey}`;
  if (paymentMethod === "online" && !vendorPayoutOperationsEnabled()) {
    throw new Refusal(503, "Paystack checkout remains paused until settlement approval is complete");
  }
  if (paymentMethod === "bank_transfer" && !directTransferFeatureEnabled()) {
    throw new Refusal(503, "Manual bank transfer checkout is not enabled yet");
  }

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
    })
      .from(cartItemsTable)
      .innerJoin(productsTable, eq(cartItemsTable.productId, productsTable.id))
      .innerJoin(storesTable, eq(cartItemsTable.storeId, storesTable.id))
      .where(eq(cartItemsTable.cartId, cart.id))
      .orderBy(asc(cartItemsTable.storeId), asc(cartItemsTable.id));

    if (!rows.length) throw new Refusal(400, "Your cart is empty");
    const storeIdsInCart = [...new Set(rows.map((row) => row.store.id))];
    const payoutRows = paymentMethod === "bank_transfer"
      ? []
      : await tx.select().from(vendorPayoutAccountsTable)
        .where(inArray(vendorPayoutAccountsTable.storeId, storeIdsInCart));
    const transferAccounts = paymentMethod === "bank_transfer"
      ? await tx.select().from(vendorDirectTransferAccountsTable)
        .where(inArray(vendorDirectTransferAccountsTable.storeId, storeIdsInCart))
        .for("update")
      : [];
    const payoutByStore = new Map(payoutRows.map((payout) => [payout.storeId, payout]));
    const transferAccountByStore = new Map(transferAccounts.map((account) => [account.storeId, account]));
    const deliveryRuleRows = deliveryRulesFeatureEnabled()
      ? await tx.select().from(storeDeliveryRuleVersionsTable)
        .where(and(
          inArray(storeDeliveryRuleVersionsTable.storeId, storeIdsInCart),
          eq(storeDeliveryRuleVersionsTable.status, "active"),
        ))
        .orderBy(asc(storeDeliveryRuleVersionsTable.storeId))
        .for("share")
      : [];
    const deliveryRuleByStore = new Map(deliveryRuleRows.map((rule) => [rule.storeId, rule]));
    const deliveryRuleWindows = deliveryRuleRows.length
      ? await tx.select().from(storeDeliveryWindowsTable)
        .where(inArray(storeDeliveryWindowsTable.ruleVersionId, deliveryRuleRows.map((rule) => rule.id)))
      : [];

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
      commissionRateBps: number | null;
      commissionCents: number | null;
      directTransferAccountId: number | null;
      deliveryRuleVersionId: number | null;
      deliveryWindowId: number | null;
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

    for (const { item, product, store } of rows) {
      const transferAccount = transferAccountByStore.get(store.id);
      const paymentReady = paymentMethod === "bank_transfer"
        ? canAcceptManualTransfer({
            featureEnabled: directTransferFeatureEnabled(),
            store,
            account: transferAccount,
          })
        : vendorCanSell(store, payoutByStore.get(store.id));
      if (paymentMethod === "bank_transfer" && !paymentReady) {
        throw new Refusal(409, `${store.name} needs an approved direct transfer account before checkout`);
      }
      if (!paymentReady || !product.isPublished || !product.isAvailable) {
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
        const deliveryRule = deliveryRuleByStore.get(store.id);
        const offersCollection = deliveryRule?.collectionEnabled ?? store.offersCollection;
        const offersDelivery = deliveryRule?.deliveryEnabled ?? store.offersDelivery;
        const requested = fulfilmentByStoreRaw[String(store.id)];
        const fulfilmentMethod: "collection" | "delivery" = requested === "delivery"
          ? "delivery"
          : requested === "collection"
            ? "collection"
            : offersCollection
              ? "collection"
              : "delivery";

        if (fulfilmentMethod === "delivery" && !offersDelivery) {
          throw new Refusal(400, `${store.name} does not offer delivery`);
        }
        if (fulfilmentMethod === "collection" && !offersCollection) {
          throw new Refusal(400, `${store.name} does not offer collection`);
        }
        if (fulfilmentMethod === "delivery" && deliveryAddress.length < 5) {
          throw new Refusal(400, "Enter a delivery address for delivery orders");
        }

        group = {
          store,
          fulfilmentMethod,
          subtotalCents: 0,
          deliveryFeeCents: fulfilmentMethod === "delivery"
            ? deliveryRule?.baseDeliveryFeeCents ?? store.deliveryFeeCents
            : 0,
          commissionRateBps: null,
          commissionCents: null,
          directTransferAccountId: transferAccount?.id ?? null,
          deliveryRuleVersionId: null,
          deliveryWindowId: null,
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
    const activePolicyRows = paymentMethod === "bank_transfer"
      ? []
      : await tx.select().from(financialPolicyVersionsTable).where(and(
          eq(financialPolicyVersionsTable.status, "active"),
          lte(financialPolicyVersionsTable.effectiveAt, now),
        )).limit(1);
    const activePolicy = activePolicyRows[0];
    if (paymentMethod !== "bank_transfer" && (!activePolicy || activePolicy.commissionRateBps === null)) {
      throw new Refusal(503, "Checkout is paused until an approved commission policy is active");
    }

    const storeIds = vendorGroups.map((group) => group.store.id);
    const overrides = activePolicy
      ? await tx.select().from(vendorCommissionOverridesTable).where(and(
          eq(vendorCommissionOverridesTable.policyVersionId, activePolicy.id),
          inArray(vendorCommissionOverridesTable.storeId, storeIds),
        ))
      : [];
    const overrideByStore = new Map(overrides
      .filter((override) => override.approvedBy !== null && override.effectiveAt !== null
        && override.effectiveAt.getTime() <= now.getTime()
        && override.agreementReference.trim().length > 0)
      .map((override) => [override.storeId, override.commissionRateBps]));

    const deliveryGroups = vendorGroups.filter((group) => group.fulfilmentMethod === "delivery");
    if (paymentMethod === "bank_transfer" && deliveryGroups.length
      && !directTransferVendorDeliveryEnabled()) {
      throw new Refusal(503, "Direct transfer currently supports collection; vendor delivery settlement is not configured");
    }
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
      if (paymentMethod !== "bank_transfer") {
        const commissionRateBps = overrideByStore.get(group.store.id) ?? activePolicy!.commissionRateBps!;
        group.commissionRateBps = commissionRateBps;
        group.commissionCents = Math.round(group.subtotalCents * commissionRateBps / 10000);
      }
      if (group.fulfilmentMethod === "collection") {
        if (group.deliveryFeeCents !== 0) throw new Refusal(409, "Collection orders must have no delivery charge");
        group.deliveryAllocation = null;
        continue;
      }
      const deliveryRule = deliveryRuleByStore.get(group.store.id);
      if (deliveryRule) {
        const quote = quoteDelivery({
          settings: {
            version: deliveryRule.version,
            timezone: deliveryRule.timezone,
            collectionEnabled: deliveryRule.collectionEnabled,
            deliveryEnabled: deliveryRule.deliveryEnabled,
            latitude: deliveryRule.latitude,
            longitude: deliveryRule.longitude,
            minimumOrderCents: deliveryRule.minimumOrderCents,
            baseDeliveryFeeCents: deliveryRule.baseDeliveryFeeCents,
            freeDeliveryThresholdCents: deliveryRule.freeDeliveryThresholdCents,
            defaultRadiusMeters: deliveryRule.defaultRadiusMeters,
          },
          windows: deliveryRuleWindows
            .filter((window) => window.ruleVersionId === deliveryRule.id),
          customerLocation: {
            latitude: deliveryLatitude ?? Number.NaN,
            longitude: deliveryLongitude ?? Number.NaN,
          },
          subtotalCents: group.subtotalCents,
          now,
        });
        if (!quote.available) {
          throw new Refusal(409, `${group.store.name}: ${quote.message}`);
        }
        group.deliveryFeeCents = quote.deliveryFeeCents;
        group.deliveryRuleVersionId = deliveryRule.id;
        group.deliveryWindowId = quote.windowId;
      }
      const deliveryPolicy = deliveryPolicyByStore.get(group.store.id);
      if (!deliveryPolicy) {
        throw new Refusal(409, `${group.store.name} needs an approved delivery responsibility before checkout`);
      }
      if (paymentMethod === "bank_transfer" && deliveryPolicy.responsibleParty !== "vendor") {
        throw new Refusal(409, `${group.store.name} needs a vendor-managed delivery arrangement for direct transfer checkout`);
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
      paymentProvider: paymentMethod === "online"
        ? "paystack"
        : paymentMethod === "bank_transfer" ? "manual_bank_transfer" : "pay_on_delivery",
      financialPolicyVersionId: activePolicy?.id ?? null,
    }).returning();

    if (paymentMethod === "online") {
      await tx.update(cartItemsTable).set({ checkoutId: checkout!.id })
        .where(eq(cartItemsTable.cartId, cart.id));
    }

    await tx.insert(paymentsTable).values({
      checkoutId: checkout!.id,
      provider: paymentMethod === "online"
        ? "paystack"
        : paymentMethod === "bank_transfer" ? "manual_bank_transfer" : "pay_on_delivery",
      providerReference: paymentMethod === "online" || paymentMethod === "bank_transfer"
        ? reference
        : `POD-${randomUUID()}`,
      amountCents: totals.totalCents,
      currency: "ZAR",
      status: "pending",
    });

    const createdOrders: Array<typeof ordersTable.$inferSelect> = [];
    for (const group of vendorGroups) {
      const orderNumber = `ORD-${randomUUID().slice(0, 8).toUpperCase()}`;
      const orderStatus = paymentMethod === "pay_on_delivery" ? "received" : "pending_payment";
      const [order] = await tx.insert(ordersTable).values({
        orderNumber,
        checkoutId: checkout!.id,
        storeId: group.store.id,
        customerUserId: user.id,
        paymentMethod,
        status: orderStatus,
        fulfilmentMethod: group.fulfilmentMethod,
        deliveryAddress: group.fulfilmentMethod === "delivery" ? deliveryAddress : null,
        deliveryLatitude: group.fulfilmentMethod === "delivery" ? deliveryLatitude : null,
        deliveryLongitude: group.fulfilmentMethod === "delivery" ? deliveryLongitude : null,
        deliveryInstructions: group.fulfilmentMethod === "delivery" ? (deliveryInstructions || null) : null,
        batchWave: group.fulfilmentMethod === "delivery" ? batchWave : null,
        pickupPin: String(randomInt(1000, 10000)),
        subtotalCents: group.subtotalCents,
        commissionRateBps: group.commissionRateBps,
        commissionCents: group.commissionCents,
        deliveryFeeCents: group.deliveryFeeCents,
        totalCents: group.subtotalCents + group.deliveryFeeCents,
      }).returning();
      if (paymentMethod === "bank_transfer") {
        if (!group.directTransferAccountId) {
          throw new Refusal(409, `${group.store.name} has no approved bank transfer account`);
        }
        const amountCents = manualTransferAmount({
          subtotalCents: group.subtotalCents,
          deliveryFeeCents: group.deliveryFeeCents,
          fulfilmentMethod: group.fulfilmentMethod,
          deliveryResponsibleParty: group.deliveryAllocation?.responsibleParty ?? null,
        });
        if (amountCents === null || amountCents !== order!.totalCents) {
          throw new Refusal(409, `${group.store.name}'s direct transfer amount does not reconcile`);
        }
        await tx.insert(vendorOrderTransfersTable).values({
          checkoutId: checkout!.id,
          orderId: order!.id,
          storeId: group.store.id,
          accountId: group.directTransferAccountId,
          reference: `TF-${orderNumber}`,
          amountCents,
          status: "pending",
        });
      }
      if (group.deliveryAllocation) {
        await tx.insert(orderDeliveryAllocationsTable).values({
          orderId: order!.id,
          policyVersionId: activePolicy?.id ?? null,
          deliveryRuleVersionId: group.deliveryRuleVersionId,
          deliveryWindowId: group.deliveryWindowId,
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
        status: orderStatus,
        note: paymentMethod === "online"
          ? "Order created; awaiting verified Paystack payment confirmation"
          : paymentMethod === "bank_transfer"
            ? "Order created; awaiting the customer's separate vendor bank transfer and vendor confirmation"
            : "Order received; payment due on delivery",
        actorUserId: user.id,
      });
      if (group.store.ownerUserId) {
        await tx.insert(notificationsTable).values({
          userId: group.store.ownerUserId,
          type: "order_received",
          title: paymentMethod === "bank_transfer" ? "New transfer awaiting confirmation" : "New order received",
          body: `${order!.orderNumber} for ${group.store.name}`,
        });
      }
      createdOrders.push(order!);
    }

    if (paymentMethod === "pay_on_delivery" || paymentMethod === "bank_transfer") {
      await tx.delete(cartItemsTable).where(eq(cartItemsTable.cartId, cart.id));
    }
    await tx.update(cartsTable).set({ updatedAt: new Date() }).where(eq(cartsTable.id, cart.id));

    return { checkout: checkout!, orders: createdOrders, paymentMethod };
  });

  res.status(201).json(CreateCheckoutResponse.parse({
    checkout: result.checkout,
    orders: await hydrateOrders(result.orders, {
      includeTransferInstructions: result.paymentMethod === "bank_transfer",
    }),
    paymentMethod: result.paymentMethod,
  }));
}));

// ---- Hosted Paystack payment initialization ----

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...value as Record<string, unknown> }
    : {};
}

router.post("/payments/initialize", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const checkoutId = parseId(raw.checkoutId);
  const [checkout] = await db.select().from(checkoutsTable).where(and(
    eq(checkoutsTable.id, checkoutId),
    eq(checkoutsTable.customerUserId, user.id),
  ));
  if (!checkout) throw new Refusal(404, "Checkout not found");
  if (checkout.paymentMethod !== "online") {
    throw new Refusal(400, checkout.paymentMethod === "bank_transfer"
      ? "This checkout uses manual vendor bank transfers; Paystack initialization is not used"
      : "This checkout uses pay on delivery");
  }
  if (!vendorPayoutOperationsEnabled()) {
    throw new Refusal(503, "Paystack split checkout is paused until settlement rules and provider confirmation are configured");
  }
  if (checkout.status === "paid") throw new Refusal(409, "This checkout is already paid");
  if (!user.email) throw new Refusal(400, "An account email is required for Paystack");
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
  res.json(ListCustomerOrdersResponse.parse(await hydrateOrders(rows)));
}));

router.get("/orders/:id", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const orderId = parseId(req.params.id);
  const [order] = await db.select().from(ordersTable)
    .where(and(eq(ordersTable.id, orderId), eq(ordersTable.customerUserId, user.id)));
  if (!order) throw new Refusal(404, "Order not found");
  const [hydrated] = await hydrateOrders([order], { includeTransferInstructions: true });
  res.json(GetCustomerOrderResponse.parse(hydrated));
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
      const [found] = await tx.select({ product: productsTable, store: storesTable })
        .from(productsTable)
        .innerJoin(storesTable, eq(productsTable.storeId, storesTable.id))
        .where(eq(productsTable.id, historicalItem.productId)).for("update");
      const quantity = Math.min(historicalItem.quantity, 20);
      if (!found || !found.product.isPublished || !found.product.isAvailable
        || !storeCanAcceptMarketplaceOrders(found.store)) {
        lines.push({ productId: historicalItem.productId, name: historicalItem.productName, quantity, status: "unavailable" });
        continue;
      }
      if (!reorderLineAvailable({
        isPublished: found.product.isPublished,
        isAvailable: found.product.isAvailable,
        canSell: storeCanAcceptMarketplaceOrders(found.store),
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
  res.json(ListVendorOrdersResponse.parse(await hydrateOrders(rows)));
}));

router.patch("/vendor/orders/:id/status", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const orderId = parseId(req.params.id);
  const parsedBody = UpdateVendorOrderStatusBody.safeParse(req.body);
  if (!parsedBody.success) throw new Refusal(400, "Check the order update");
  const input = parsedBody.data;
  const nextStatus = input.status as OrderStatus;
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 300) : "";

  const stores = await db.select().from(storesTable).where(eq(storesTable.ownerUserId, user.id)).orderBy(asc(storesTable.id));
  const store = stores.find((s) => s.status === "approved");
  if (!store) throw new Refusal(403, "Approved vendor store required");
  const [candidate] = await db.select({
    checkoutId: ordersTable.checkoutId,
    paymentMethod: ordersTable.paymentMethod,
  }).from(ordersTable).where(and(eq(ordersTable.id, orderId), eq(ordersTable.storeId, store.id))).limit(1);
  if (!candidate) throw new Refusal(404, "Order not found");

  const updated = await db.transaction(async (tx) => {
    if (candidate.paymentMethod === "bank_transfer") {
      await tx.select({ id: checkoutsTable.id }).from(checkoutsTable)
        .where(eq(checkoutsTable.id, candidate.checkoutId)).for("update");
    }
    const [order] = await tx.select().from(ordersTable)
      .where(and(eq(ordersTable.id, orderId), eq(ordersTable.storeId, store.id)))
      .for("update");
    if (!order) return null;
    if (!canVendorTransition(order.status as OrderStatus, nextStatus, order.paymentMethod)) {
      throw new Refusal(409, `Cannot move order from ${order.status} to ${nextStatus}`);
    }
    if (order.paymentMethod === "bank_transfer" && nextStatus === "cancelled") {
      if (input.confirmNoTransferReceived !== true || note.length < 8) {
        throw new Refusal(400, "Confirm no transfer was received and provide a cancellation reason");
      }
      const [transfer] = await tx.select().from(vendorOrderTransfersTable)
        .where(eq(vendorOrderTransfersTable.orderId, order.id)).for("update");
      if (!transfer || transfer.status !== "pending") {
        throw new Refusal(409, "This transfer can no longer be cancelled as unpaid");
      }
      await tx.update(vendorOrderTransfersTable).set({
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledByUserId: user.id,
        cancellationReason: note,
        updatedAt: new Date(),
      }).where(eq(vendorOrderTransfersTable.id, transfer.id));
      await tx.insert(auditLogsTable).values({
        actorUserId: user.id,
        action: "vendor.manual_transfer_unpaid_cancellation",
        detail: `Order ${order.id}, checkout ${order.checkoutId}; vendor attested no transfer was received`,
      });
    }
    const updates: Partial<typeof ordersTable.$inferInsert> = { status: nextStatus, updatedAt: new Date() };
    if (nextStatus === "ready_for_collection" && !order.pickupPin) {
      updates.pickupPin = String(randomInt(1000, 10000));
    }
    if (nextStatus === "out_for_delivery" && (input.runnerName !== undefined || input.runnerPhone !== undefined)) {
      const runnerName = typeof input.runnerName === "string" ? input.runnerName.trim().slice(0, 80) : "";
      const runnerPhone = typeof input.runnerPhone === "string" ? input.runnerPhone.trim() : "";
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
    if (order.paymentMethod === "bank_transfer" && nextStatus === "cancelled") {
      const transferRows = await tx.select({ status: vendorOrderTransfersTable.status })
        .from(vendorOrderTransfersTable)
        .where(eq(vendorOrderTransfersTable.checkoutId, order.checkoutId));
      const state = manualTransferCheckoutState(transferRows.map((transfer) => transfer.status));
      await tx.update(checkoutsTable).set({ status: state.checkoutStatus, updatedAt: new Date() })
        .where(eq(checkoutsTable.id, order.checkoutId));
      const [payment] = await tx.select().from(paymentsTable).where(and(
        eq(paymentsTable.checkoutId, order.checkoutId),
        eq(paymentsTable.provider, "manual_bank_transfer"),
      )).for("update");
      if (payment) {
        await tx.update(paymentsTable).set({
          status: state.paymentStatus,
          eventMetadata: {
            ...jsonObject(payment.eventMetadata),
            manualTransferUpdate: { action: "vendor_cancelled_unpaid_order", orderId: order.id },
          },
          updatedAt: new Date(),
        }).where(eq(paymentsTable.id, payment.id));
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
  res.json(UpdateVendorOrderStatusResponse.parse(hydrated));
}));

router.post("/vendor/orders/:id/direct-transfer/confirm", requireUser, withRefusal(async (req, res) => {
  if (!directTransferFeatureEnabled()) throw new Refusal(503, "Manual bank transfer setup is not enabled");
  const user = res.locals.user as AppUser;
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const orderId = parseId(req.params.id);
  const stores = await db.select().from(storesTable)
    .where(eq(storesTable.ownerUserId, user.id)).orderBy(asc(storesTable.id));
  const store = stores.find((candidateStore) => candidateStore.status === "approved");
  if (!store) throw new Refusal(403, "Approved vendor store required");
  const [candidate] = await db.select({
    checkoutId: ordersTable.checkoutId,
  }).from(ordersTable).where(and(
    eq(ordersTable.id, orderId),
    eq(ordersTable.storeId, store.id),
    eq(ordersTable.paymentMethod, "bank_transfer"),
  )).limit(1);
  if (!candidate) throw new Refusal(404, "Transfer order not found");

  const updated = await db.transaction(async (tx) => {
    await tx.select({ id: checkoutsTable.id }).from(checkoutsTable)
      .where(eq(checkoutsTable.id, candidate.checkoutId)).for("update");
    const [order] = await tx.select().from(ordersTable).where(and(
      eq(ordersTable.id, orderId),
      eq(ordersTable.storeId, store.id),
      eq(ordersTable.paymentMethod, "bank_transfer"),
    )).for("update");
    if (!order) return null;
    const [transfer] = await tx.select().from(vendorOrderTransfersTable)
      .where(eq(vendorOrderTransfersTable.orderId, order.id)).for("update");
    if (!transfer) throw new Refusal(409, "Transfer details are missing for this order");
    if (transfer.status === "confirmed") return order;
    if (transfer.status !== "pending" || order.status !== "pending_payment") {
      throw new Refusal(409, "This transfer is not awaiting vendor confirmation");
    }

    const now = new Date();
    await tx.update(vendorOrderTransfersTable).set({
      status: "confirmed",
      confirmedAt: now,
      confirmedByUserId: user.id,
      updatedAt: now,
    }).where(eq(vendorOrderTransfersTable.id, transfer.id));
    const [after] = await tx.update(ordersTable).set({
      status: "payment_confirmed",
      updatedAt: now,
    }).where(eq(ordersTable.id, order.id)).returning();
    await tx.insert(orderStatusHistoryTable).values({
      orderId: order.id,
      status: "payment_confirmed",
      note: "Vendor attested receipt of the manual bank transfer; no payment-provider verification was performed",
      actorUserId: user.id,
    });
    await tx.insert(auditLogsTable).values({
      actorUserId: user.id,
      action: "vendor.manual_transfer_receipt_attested",
      detail: `Order ${order.id}, checkout ${order.checkoutId}`,
    });

    const transferRows = await tx.select({ status: vendorOrderTransfersTable.status })
      .from(vendorOrderTransfersTable)
      .where(eq(vendorOrderTransfersTable.checkoutId, order.checkoutId));
    const state = manualTransferCheckoutState(transferRows.map((row) => row.status));
    await tx.update(checkoutsTable).set({ status: state.checkoutStatus, updatedAt: now })
      .where(eq(checkoutsTable.id, order.checkoutId));
    const [payment] = await tx.select().from(paymentsTable).where(and(
      eq(paymentsTable.checkoutId, order.checkoutId),
      eq(paymentsTable.provider, "manual_bank_transfer"),
    )).for("update");
    if (payment) {
      await tx.update(paymentsTable).set({
        status: state.paymentStatus,
        eventMetadata: {
          ...jsonObject(payment.eventMetadata),
          manualTransferUpdate: {
            action: "recipient_vendor_attestation",
            orderId: order.id,
            confirmedAt: now.toISOString(),
          },
        },
        updatedAt: now,
      }).where(eq(paymentsTable.id, payment.id));
    }
    await tx.insert(notificationsTable).values({
      userId: order.customerUserId,
      type: "order_status",
      title: "Vendor confirmed your transfer",
      body: `${order.orderNumber} is now ready for the vendor to process`,
    });
    return after!;
  });
  if (!updated) throw new Refusal(404, "Transfer order not found");
  const [hydrated] = await hydrateOrders([updated]);
  res.json(ConfirmVendorDirectTransferResponse.parse(hydrated));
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
