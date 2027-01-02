import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  auditLogsTable,
  db,
  storesTable,
  storeDeliveryRuleVersionsTable,
  storeDeliveryWindowsTable,
} from "@workspace/db";
import {
  GetVendorStoreDeliveryRulesResponse,
  SaveVendorStoreDeliveryRulesBody,
  SaveVendorStoreDeliveryRulesResponse,
} from "@workspace/api-zod";
import {
  canManageDeliveryRules,
  deliveryRulesFeatureEnabled,
  validateDeliveryRuleConfiguration,
  type DeliveryWindowRule,
} from "../lib/deliveryRulePolicy";
import { requireUser, type AppUser } from "../middlewares/auth";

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

async function ownStore(user: AppUser) {
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const [store] = await db.select().from(storesTable)
    .where(eq(storesTable.ownerUserId, user.id))
    .orderBy(asc(storesTable.id)).limit(1);
  if (!store || !canManageDeliveryRules(user, store)) throw new Refusal(403, "An approved vendor store is required");
  return store;
}

type CurrentRule = {
  settings: typeof storeDeliveryRuleVersionsTable.$inferSelect | null;
  windows: Array<typeof storeDeliveryWindowsTable.$inferSelect>;
};

async function currentRule(storeId: number): Promise<CurrentRule> {
  const [settings] = await db.select().from(storeDeliveryRuleVersionsTable)
    .where(and(
      eq(storeDeliveryRuleVersionsTable.storeId, storeId),
      eq(storeDeliveryRuleVersionsTable.status, "active"),
    )).limit(1);
  const windows = settings
    ? await db.select().from(storeDeliveryWindowsTable)
      .where(eq(storeDeliveryWindowsTable.ruleVersionId, settings.id))
      .orderBy(asc(storeDeliveryWindowsTable.dayOfWeek), asc(storeDeliveryWindowsTable.startLocalTime))
    : [];
  return { settings: settings ?? null, windows };
}

function toResponse(
  store: Awaited<ReturnType<typeof ownStore>>,
  current: Awaited<ReturnType<typeof currentRule>>,
  featureEnabled: boolean,
) {
  return {
    featureEnabled,
    settings: current.settings ? {
      id: current.settings.id,
      storeId: current.settings.storeId,
      version: current.settings.version,
      timezone: current.settings.timezone,
      status: current.settings.status,
      collectionEnabled: current.settings.collectionEnabled,
      deliveryEnabled: current.settings.deliveryEnabled,
      latitude: current.settings.latitude,
      longitude: current.settings.longitude,
      minimumOrderCents: current.settings.minimumOrderCents,
      baseDeliveryFeeCents: current.settings.baseDeliveryFeeCents,
      freeDeliveryThresholdCents: current.settings.freeDeliveryThresholdCents,
      defaultRadiusMeters: current.settings.defaultRadiusMeters,
      windows: current.windows.map((window) => ({
        id: window.id,
        dayOfWeek: window.dayOfWeek,
        startLocalTime: window.startLocalTime,
        endLocalTime: window.endLocalTime,
        deliveryAllowed: window.deliveryAllowed,
        radiusMeters: window.radiusMeters,
        deliveryFeeOverrideCents: window.deliveryFeeOverrideCents,
      })),
      createdAt: current.settings.createdAt.toISOString(),
    } : null,
    windows: current.windows.map((window) => ({
      id: window.id,
      dayOfWeek: window.dayOfWeek,
      startLocalTime: window.startLocalTime,
      endLocalTime: window.endLocalTime,
      deliveryAllowed: window.deliveryAllowed,
      radiusMeters: window.radiusMeters,
      deliveryFeeOverrideCents: window.deliveryFeeOverrideCents,
    })),
    legacySettings: {
      offersDelivery: store.offersDelivery,
      offersCollection: store.offersCollection,
      deliveryFeeCents: store.deliveryFeeCents,
      deliveryRadiusKm: store.deliveryRadiusKm,
    },
  };
}

router.get("/vendor/store/delivery-rules", requireUser, withRefusal(async (_req, res) => {
  const store = await ownStore(res.locals.user as AppUser);
  const current: Awaited<ReturnType<typeof currentRule>> = deliveryRulesFeatureEnabled()
    ? await currentRule(store.id)
    : { settings: null, windows: [] };
  const response = toResponse(store, current, deliveryRulesFeatureEnabled());
  res.json(GetVendorStoreDeliveryRulesResponse.parse(response));
}));

router.put("/vendor/store/delivery-rules", requireUser, withRefusal(async (req, res) => {
  if (!deliveryRulesFeatureEnabled()) {
    throw new Refusal(503, "Time-based delivery rules are not enabled until the reviewed database migration is applied");
  }
  const parsed = SaveVendorStoreDeliveryRulesBody.safeParse(req.body);
  if (!parsed.success) throw new Refusal(400, "Check the delivery settings and try again");
  const input = parsed.data;
  const user = res.locals.user as AppUser;
  const store = await ownStore(user);

  const windowRules: DeliveryWindowRule[] = input.windows.map((window, index) => ({
    ...window,
    id: index + 1,
  }));
  const configurationError = validateDeliveryRuleConfiguration({ ...input, windows: windowRules });
  if (configurationError) throw new Refusal(400, configurationError);

  const saved = await db.transaction(async (tx) => {
    const [lockedStore] = await tx.select({ id: storesTable.id }).from(storesTable)
      .where(eq(storesTable.id, store.id)).for("update");
    if (!lockedStore) throw new Refusal(404, "Store not found");

    const [latest] = await tx.select().from(storeDeliveryRuleVersionsTable)
      .where(eq(storeDeliveryRuleVersionsTable.storeId, store.id))
      .orderBy(desc(storeDeliveryRuleVersionsTable.version)).limit(1);
    const version = (latest?.version ?? 0) + 1;
    if (latest?.status === "active") {
      await tx.update(storeDeliveryRuleVersionsTable)
        .set({ status: "retired" })
        .where(eq(storeDeliveryRuleVersionsTable.id, latest.id));
    }
    const [settings] = await tx.insert(storeDeliveryRuleVersionsTable).values({
      storeId: store.id,
      version,
      status: "active",
      timezone: "Africa/Johannesburg",
      collectionEnabled: input.collectionEnabled,
      deliveryEnabled: input.deliveryEnabled,
      latitude: input.latitude,
      longitude: input.longitude,
      minimumOrderCents: input.minimumOrderCents,
      baseDeliveryFeeCents: input.baseDeliveryFeeCents,
      freeDeliveryThresholdCents: input.freeDeliveryThresholdCents,
      defaultRadiusMeters: input.defaultRadiusMeters,
      createdBy: user.id,
    }).returning();
    const windows = input.windows.length
      ? await tx.insert(storeDeliveryWindowsTable).values(input.windows.map((window) => ({
        ruleVersionId: settings!.id,
        dayOfWeek: window.dayOfWeek,
        startLocalTime: window.startLocalTime,
        endLocalTime: window.endLocalTime,
        deliveryAllowed: window.deliveryAllowed,
        radiusMeters: window.radiusMeters,
        deliveryFeeOverrideCents: window.deliveryFeeOverrideCents,
      }))).returning()
      : [];
    await tx.insert(auditLogsTable).values({
      actorUserId: user.id,
      action: "store_delivery_rules.version_created",
      detail: `Store ${store.id}, delivery rule version ${version}`,
    });
    return { settings: settings!, windows };
  });
  const response = toResponse(store, saved, true);
  res.json(SaveVendorStoreDeliveryRulesResponse.parse(response));
}));

export default router;
