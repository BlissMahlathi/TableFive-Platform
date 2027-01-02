import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  cartItemModifiersTable,
  cartItemsTable,
  cartsTable,
  db,
  modifierGroupsTable,
  modifierOptionsTable,
  productModifierGroupsTable,
  productsTable,
  storesTable,
  storeDeliveryRuleVersionsTable,
  storeDeliveryWindowsTable,
  vendorDirectTransferAccountsTable,
} from "@workspace/db";
import {
  groupCartByVendor,
  MAX_CART_INSTRUCTIONS_LENGTH,
  MAX_CART_ITEM_QUANTITY,
  normalizeInstructions,
  validateModifierSelections,
  type CartItemDTO,
  type CartModifierGroupRule,
} from "../lib/cartPolicy";
import {
  CreateCartDeliveryQuoteBody,
  CreateCartDeliveryQuoteResponse,
} from "@workspace/api-zod";
import { requireUser, type AppUser } from "../middlewares/auth";
import { storeCanAcceptMarketplaceOrders } from "../lib/vendorPayoutPolicy";
import {
  directTransferFeatureEnabled,
  directTransferVendorDeliveryEnabled,
} from "../lib/manualTransferPolicy";
import { deliveryRulesFeatureEnabled, quoteDelivery } from "../lib/deliveryRulePolicy";

const router: IRouter = Router();

function parsePositiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647 ? value : null;
}

function parseOptionIds(value: unknown): number[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) return null;
  const ids: number[] = [];
  for (const item of value) {
    const id = parsePositiveInt(item);
    if (id === null) return null;
    ids.push(id);
  }
  return ids;
}

function parseInstructions(value: unknown): { ok: true; value: string | null | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string" || value.length > MAX_CART_INSTRUCTIONS_LENGTH) return { ok: false };
  return { ok: true, value };
}

function parseAddCartItem(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  const productId = parsePositiveInt(raw.productId);
  const quantity = raw.quantity === undefined ? 1 : parsePositiveInt(raw.quantity);
  const modifierOptionIds = parseOptionIds(raw.modifierOptionIds);
  const instructions = parseInstructions(raw.instructions);
  if (productId === null || quantity === null || quantity > MAX_CART_ITEM_QUANTITY || modifierOptionIds === null || !instructions.ok) {
    return null;
  }
  return { productId, quantity, modifierOptionIds, instructions: instructions.value };
}

function parseUpdateCartItem(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  const quantity = raw.quantity === undefined ? undefined : parsePositiveInt(raw.quantity);
  if (quantity === null || (quantity !== undefined && quantity > MAX_CART_ITEM_QUANTITY)) return null;
  const modifierOptionIds = raw.modifierOptionIds === undefined ? undefined : parseOptionIds(raw.modifierOptionIds);
  if (modifierOptionIds === null) return null;
  const instructions = parseInstructions(raw.instructions);
  if (!instructions.ok) return null;
  return { quantity, modifierOptionIds, instructions: instructions.value };
}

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

async function getOrCreateCartId(userId: AppUser["id"]): Promise<number> {
  const [existing] = await db.select({ id: cartsTable.id }).from(cartsTable).where(eq(cartsTable.userId, userId));
  if (existing) return existing.id;
  await db.insert(cartsTable).values({ userId }).onConflictDoNothing();
  const [created] = await db.select({ id: cartsTable.id }).from(cartsTable).where(eq(cartsTable.userId, userId));
  return created!.id;
}

async function loadProductModifierRules(productId: number): Promise<CartModifierGroupRule[]> {
  const links = await db.select({ groupId: productModifierGroupsTable.groupId, sortOrder: productModifierGroupsTable.sortOrder })
    .from(productModifierGroupsTable)
    .where(eq(productModifierGroupsTable.productId, productId))
    .orderBy(asc(productModifierGroupsTable.sortOrder));
  if (!links.length) return [];

  const groupIds = links.map((l) => l.groupId);
  const [groups, options] = await Promise.all([
    db.select().from(modifierGroupsTable).where(inArray(modifierGroupsTable.id, groupIds)),
    db.select().from(modifierOptionsTable)
      .where(inArray(modifierOptionsTable.groupId, groupIds))
      .orderBy(asc(modifierOptionsTable.sortOrder), asc(modifierOptionsTable.id)),
  ]);

  return links.flatMap((link) => {
    const group = groups.find((g) => g.id === link.groupId);
    if (!group) return [];
    return [{
      id: group.id,
      name: group.name,
      minSelect: group.minSelect,
      maxSelect: group.maxSelect,
      isActive: group.isActive,
      options: options
        .filter((o) => o.groupId === group.id)
        .map((o) => ({
          id: o.id,
          name: o.name,
          priceDeltaCents: o.priceDeltaCents,
          isAvailable: o.isAvailable,
        })),
    }];
  });
}

async function loadCart(userId: AppUser["id"]) {
  const directTransferEnabled = directTransferFeatureEnabled();
  const [cart] = await db.select({ id: cartsTable.id }).from(cartsTable).where(eq(cartsTable.userId, userId));
  if (!cart) return {
    ...groupCartByVendor([]),
    directTransferEnabled,
    directTransferDeliveryEnabled: directTransferVendorDeliveryEnabled(),
  };

  const rows = await db.select({
    item: cartItemsTable,
    product: productsTable,
    store: storesTable,
  })
    .from(cartItemsTable)
    .innerJoin(productsTable, eq(cartItemsTable.productId, productsTable.id))
    .innerJoin(storesTable, eq(cartItemsTable.storeId, storesTable.id))
    .where(eq(cartItemsTable.cartId, cart.id))
    .orderBy(asc(cartItemsTable.createdAt), asc(cartItemsTable.id));

  if (!rows.length) return {
    ...groupCartByVendor([]),
    directTransferEnabled,
    directTransferDeliveryEnabled: directTransferVendorDeliveryEnabled(),
  };

  const itemIds = rows.map((r) => r.item.id);
  const modifierRows = await db.select({
    cartItemId: cartItemModifiersTable.cartItemId,
    groupId: modifierGroupsTable.id,
    groupName: modifierGroupsTable.name,
    optionId: modifierOptionsTable.id,
    optionName: modifierOptionsTable.name,
    priceDeltaCents: modifierOptionsTable.priceDeltaCents,
    isAvailable: modifierOptionsTable.isAvailable,
  })
    .from(cartItemModifiersTable)
    .innerJoin(modifierGroupsTable, eq(cartItemModifiersTable.groupId, modifierGroupsTable.id))
    .innerJoin(modifierOptionsTable, eq(cartItemModifiersTable.optionId, modifierOptionsTable.id))
    .where(inArray(cartItemModifiersTable.cartItemId, itemIds))
    .orderBy(asc(modifierGroupsTable.id), asc(modifierOptionsTable.sortOrder), asc(modifierOptionsTable.id));

  const items: CartItemDTO[] = rows.map(({ item, product, store }) => {
    const unitPriceCents = product.promoPriceCents ?? product.basePriceCents;
    const mods = modifierRows.filter((m) => m.cartItemId === item.id);
    const extrasCents = mods.reduce((sum, m) => sum + m.priceDeltaCents, 0);
    const allModsAvailable = mods.every((m) => m.isAvailable);
    const isAvailable = storeCanAcceptMarketplaceOrders(store)
      && product.isPublished && product.isAvailable && allModsAvailable;

    return {
      id: item.id,
      storeId: store.id,
      storeName: store.name,
      storeSlug: store.slug,
      offersDelivery: store.offersDelivery,
      offersCollection: store.offersCollection,
      deliveryFeeCents: store.deliveryFeeCents,
      productId: product.id,
      productName: product.name,
      imageUrl: product.imageUrl,
      unitPriceCents,
      extrasCents,
      quantity: item.quantity,
      lineTotalCents: (unitPriceCents + extrasCents) * item.quantity,
      instructions: item.instructions,
      isAvailable,
      modifiers: mods.map(({ groupId, groupName, optionId, optionName, priceDeltaCents }) => ({
        groupId,
        groupName,
        optionId,
        optionName,
        priceDeltaCents,
      })),
    };
  });

  const grouped = groupCartByVendor(items);
  const storeIds = grouped.vendors.map((vendor) => vendor.storeId);
  const [transferAccounts, deliveryRules] = await Promise.all([
    directTransferEnabled
      ? db.select({
        storeId: vendorDirectTransferAccountsTable.storeId,
        status: vendorDirectTransferAccountsTable.status,
      }).from(vendorDirectTransferAccountsTable)
        .where(inArray(vendorDirectTransferAccountsTable.storeId, storeIds))
      : Promise.resolve([]),
    deliveryRulesFeatureEnabled() && storeIds.length
      ? db.select().from(storeDeliveryRuleVersionsTable)
        .where(and(
          inArray(storeDeliveryRuleVersionsTable.storeId, storeIds),
          eq(storeDeliveryRuleVersionsTable.status, "active"),
        ))
      : Promise.resolve([]),
  ]);
  const transferStatusByStore = new Map(transferAccounts.map((account) => [account.storeId, account.status]));
  const deliveryRulesByStore = new Map(deliveryRules.map((rule) => [rule.storeId, rule]));
  return {
    ...grouped,
    directTransferEnabled,
    directTransferDeliveryEnabled: directTransferVendorDeliveryEnabled(),
    vendors: grouped.vendors.map((vendor) => {
      const directTransferStatus = directTransferEnabled
        ? transferStatusByStore.get(vendor.storeId) ?? "not_configured"
        : "disabled";
      const deliveryRule = deliveryRulesByStore.get(vendor.storeId);
      return {
        ...vendor,
        offersDelivery: deliveryRule?.deliveryEnabled ?? vendor.offersDelivery,
        offersCollection: deliveryRule?.collectionEnabled ?? vendor.offersCollection,
        deliveryFeeCents: deliveryRule?.baseDeliveryFeeCents ?? vendor.deliveryFeeCents,
        directTransferStatus,
        directTransferReady: directTransferStatus === "approved",
      };
    }),
  };
}

router.get("/cart", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  res.json(await loadCart(user.id));
}));

router.post("/cart/delivery-quote", requireUser, withRefusal(async (req, res) => {
  const parsed = CreateCartDeliveryQuoteBody.safeParse(req.body);
  if (!parsed.success) throw new Refusal(400, "Choose a valid delivery location");
  const latitude = parsed.data.latitude ?? null;
  const longitude = parsed.data.longitude ?? null;
  if ((latitude === null) !== (longitude === null)) {
    throw new Refusal(400, "Share both location coordinates or neither");
  }

  const user = res.locals.user as AppUser;
  const cart = await loadCart(user.id);
  const storeIds = cart.vendors.map((vendor) => vendor.storeId);
  const rules = deliveryRulesFeatureEnabled() && storeIds.length
    ? await db.select().from(storeDeliveryRuleVersionsTable)
      .where(and(
        inArray(storeDeliveryRuleVersionsTable.storeId, storeIds),
        eq(storeDeliveryRuleVersionsTable.status, "active"),
      ))
    : [];
  const ruleByStore = new Map(rules.map((rule) => [rule.storeId, rule]));
  const windows = rules.length
    ? await db.select().from(storeDeliveryWindowsTable)
      .where(inArray(storeDeliveryWindowsTable.ruleVersionId, rules.map((rule) => rule.id)))
    : [];
  const response = {
    vendors: cart.vendors.map((vendor) => {
      const rule = ruleByStore.get(vendor.storeId);
      if (!rule) {
        const deliveryAvailable = vendor.offersDelivery;
        return {
          storeId: vendor.storeId,
          storeName: vendor.storeName,
          status: deliveryAvailable ? "legacy" as const : "not_offered" as const,
          message: deliveryAvailable
            ? "Legacy delivery settings apply; the vendor will confirm the address at checkout."
            : "This vendor does not offer delivery.",
          deliveryAvailable,
          collectionAvailable: vendor.offersCollection,
          deliveryFeeCents: deliveryAvailable ? vendor.deliveryFeeCents : 0,
          distanceMeters: null,
          radiusMeters: null,
          minimumOrderCents: 0,
          freeDeliveryThresholdCents: null,
          ruleVersion: null,
          windowId: null,
          activeWindowEndsAt: null,
          nextOpenAt: null,
        };
      }
      const quote = quoteDelivery({
        settings: {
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
        },
        windows: windows.filter((window) => window.ruleVersionId === rule.id),
        customerLocation: {
          latitude: latitude ?? Number.NaN,
          longitude: longitude ?? Number.NaN,
        },
        subtotalCents: vendor.subtotalCents,
      });
      return {
        storeId: vendor.storeId,
        storeName: vendor.storeName,
        ...quote,
        deliveryAvailable: quote.available,
        collectionAvailable: rule.collectionEnabled,
      };
    }),
  };
  res.json(CreateCartDeliveryQuoteResponse.parse(response));
}));

router.post("/cart/items", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const data = parseAddCartItem(req.body);
  if (!data) throw new Refusal(400, "Check the dish details and try again");

  const [found] = await db.select({ product: productsTable, store: storesTable })
    .from(productsTable)
    .innerJoin(storesTable, eq(productsTable.storeId, storesTable.id))
    .where(eq(productsTable.id, data.productId));

  if (!found || !found.product.isPublished) {
    throw new Refusal(404, "Dish not found");
  }
  if (!storeCanAcceptMarketplaceOrders(found.store)) {
    throw new Refusal(409, "Ordering from this store is paused until store activation is complete");
  }
  if (!found.product.isAvailable) {
    throw new Refusal(409, "This dish is currently unavailable");
  }
  if (found.product.stockQuantity !== null && found.product.stockQuantity < data.quantity) {
    throw new Refusal(409, found.product.stockQuantity <= 0
      ? "This dish is currently out of stock"
      : `Only ${found.product.stockQuantity} left in stock`);
  }

  const rules = await loadProductModifierRules(found.product.id);
  const validation = validateModifierSelections(rules, data.modifierOptionIds);
  if (!validation.ok) throw new Refusal(400, validation.error);

  const cartId = await getOrCreateCartId(user.id);
  const instructions = normalizeInstructions(data.instructions);

  await db.transaction(async (tx) => {
    const [lockedProduct] = await tx.select({ stockQuantity: productsTable.stockQuantity })
      .from(productsTable).where(eq(productsTable.id, found.product.id)).for("update");
    const candidateRows = await tx.select({ id: cartItemsTable.id, quantity: cartItemsTable.quantity, instructions: cartItemsTable.instructions })
      .from(cartItemsTable).where(and(
        eq(cartItemsTable.cartId, cartId),
        eq(cartItemsTable.productId, found.product.id),
      ));
    const candidateIds = candidateRows.map((row) => row.id);
    const modifierRows = candidateIds.length
      ? await tx.select({
          cartItemId: cartItemModifiersTable.cartItemId,
          optionId: cartItemModifiersTable.optionId,
        }).from(cartItemModifiersTable).where(inArray(cartItemModifiersTable.cartItemId, candidateIds))
      : [];
    const selectedIds = [...new Set(validation.selected.map((item) => item.optionId))].sort((a, b) => a - b);
    const existing = candidateRows.find((row) =>
      row.instructions === instructions
      && [...new Set(modifierRows.filter((modifier) => modifier.cartItemId === row.id).map((modifier) => modifier.optionId))]
        .sort((a, b) => a - b).join(",") === selectedIds.join(","));

    if (existing) {
      const nextQuantity = existing.quantity + data.quantity;
      if (lockedProduct?.stockQuantity !== null && lockedProduct?.stockQuantity !== undefined
        && lockedProduct.stockQuantity < nextQuantity) {
        throw new Refusal(409, lockedProduct.stockQuantity <= 0
          ? "This dish is currently out of stock"
          : `Only ${lockedProduct.stockQuantity} left in stock`);
      }
      await tx.update(cartItemsTable).set({ quantity: nextQuantity, updatedAt: new Date() })
        .where(eq(cartItemsTable.id, existing.id));
    } else {
      const [item] = await tx.insert(cartItemsTable).values({
        cartId,
        storeId: found.store.id,
        productId: found.product.id,
        quantity: data.quantity,
        instructions,
      }).returning({ id: cartItemsTable.id });
      if (validation.selected.length) {
        await tx.insert(cartItemModifiersTable).values(
          validation.selected.map((m) => ({
            cartItemId: item!.id,
            groupId: m.groupId,
            optionId: m.optionId,
          })),
        );
      }
    }
    await tx.update(cartsTable).set({ updatedAt: new Date() }).where(eq(cartsTable.id, cartId));
  });

  res.status(201).json(await loadCart(user.id));
}));

router.patch("/cart/items/:id", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const itemId = Number(req.params.id);
  if (!Number.isInteger(itemId) || itemId < 1) throw new Refusal(404, "Cart item not found");

  const data = parseUpdateCartItem(req.body);
  if (!data) throw new Refusal(400, "Check the item details and try again");

  const [owned] = await db.select({ item: cartItemsTable })
    .from(cartItemsTable)
    .innerJoin(cartsTable, eq(cartItemsTable.cartId, cartsTable.id))
    .where(and(eq(cartItemsTable.id, itemId), eq(cartsTable.userId, user.id)));

  if (!owned) throw new Refusal(404, "Cart item not found");

  let nextModifiers: Array<{ groupId: number; optionId: number }> | undefined;
  if (data.modifierOptionIds !== undefined) {
    const rules = await loadProductModifierRules(owned.item.productId);
    const validation = validateModifierSelections(rules, data.modifierOptionIds);
    if (!validation.ok) throw new Refusal(400, validation.error);
    nextModifiers = validation.selected.map((m) => ({ groupId: m.groupId, optionId: m.optionId }));
  }

  await db.transaction(async (tx) => {
    if (data.quantity !== undefined) {
      const [lockedProduct] = await tx.select({ stockQuantity: productsTable.stockQuantity })
        .from(productsTable).where(eq(productsTable.id, owned.item.productId)).for("update");
      if (lockedProduct?.stockQuantity !== null && lockedProduct?.stockQuantity !== undefined
        && lockedProduct.stockQuantity < data.quantity) {
        throw new Refusal(409, lockedProduct.stockQuantity <= 0
          ? "This dish is currently out of stock"
          : `Only ${lockedProduct.stockQuantity} left in stock`);
      }
    }
    const updates: Partial<typeof cartItemsTable.$inferInsert> = { updatedAt: new Date() };
    if (data.quantity !== undefined) updates.quantity = data.quantity;
    if (data.instructions !== undefined) updates.instructions = normalizeInstructions(data.instructions);

    await tx.update(cartItemsTable).set(updates).where(eq(cartItemsTable.id, owned.item.id));
    if (nextModifiers !== undefined) {
      await tx.delete(cartItemModifiersTable).where(eq(cartItemModifiersTable.cartItemId, owned.item.id));
      if (nextModifiers.length) {
        await tx.insert(cartItemModifiersTable).values(
          nextModifiers.map((m) => ({ cartItemId: owned.item.id, groupId: m.groupId, optionId: m.optionId })),
        );
      }
    }
    await tx.update(cartsTable).set({ updatedAt: new Date() }).where(eq(cartsTable.id, owned.item.cartId));
  });

  res.json(await loadCart(user.id));
}));

router.delete("/cart/items/:id", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const itemId = Number(req.params.id);
  if (!Number.isInteger(itemId) || itemId < 1) throw new Refusal(404, "Cart item not found");

  const [owned] = await db.select({ id: cartItemsTable.id, cartId: cartItemsTable.cartId })
    .from(cartItemsTable)
    .innerJoin(cartsTable, eq(cartItemsTable.cartId, cartsTable.id))
    .where(and(eq(cartItemsTable.id, itemId), eq(cartsTable.userId, user.id)));

  if (!owned) throw new Refusal(404, "Cart item not found");

  await db.delete(cartItemsTable).where(eq(cartItemsTable.id, owned.id));
  await db.update(cartsTable).set({ updatedAt: new Date() }).where(eq(cartsTable.id, owned.cartId));

  res.json(await loadCart(user.id));
}));

router.delete("/cart", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  const [cart] = await db.select({ id: cartsTable.id }).from(cartsTable).where(eq(cartsTable.userId, user.id));
  if (cart) {
    await db.delete(cartItemsTable).where(eq(cartItemsTable.cartId, cart.id));
    await db.update(cartsTable).set({ updatedAt: new Date() }).where(eq(cartsTable.id, cart.id));
  }
  res.json(groupCartByVendor([]));
}));

export default router;
