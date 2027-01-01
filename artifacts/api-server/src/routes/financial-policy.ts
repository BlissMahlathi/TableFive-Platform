import { and, desc, eq, inArray } from "drizzle-orm";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  ActivateFinancialPolicyBody,
  ActivateFinancialPolicyParams,
  ActivateFinancialPolicyResponse,
  CreateDeliveryPartnerBody,
  CreateDeliveryPartnerResponse,
  CreateFinancialPolicyDraftBody,
  CreateFinancialPolicyDraftResponse,
  ListDeliveryPartnersResponse,
  ListFinancialPoliciesResponse,
  ListStoreDeliveryPoliciesResponse,
  UpdateStoreDeliveryPolicyBody,
  UpdateStoreDeliveryPolicyParams,
  UpdateStoreDeliveryPolicyResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  deliveryPartnersTable,
  financialPolicyVersionsTable,
  storesTable,
  storeDeliveryPoliciesTable,
  vendorCommissionOverridesTable,
} from "@workspace/db";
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
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) {
    throw new Refusal(400, "Use a valid record ID");
  }
  return id;
}

async function policyRows() {
  const [policies, overrideRows] = await Promise.all([
    db.select().from(financialPolicyVersionsTable)
      .orderBy(desc(financialPolicyVersionsTable.createdAt), desc(financialPolicyVersionsTable.id)),
    db.select({
      override: vendorCommissionOverridesTable,
      storeName: storesTable.name,
    }).from(vendorCommissionOverridesTable)
      .innerJoin(storesTable, eq(vendorCommissionOverridesTable.storeId, storesTable.id)),
  ]);
  const overridesByPolicy = new Map<number, typeof overrideRows>();
  for (const row of overrideRows) {
    const id = row.override.policyVersionId;
    overridesByPolicy.set(id, [...(overridesByPolicy.get(id) ?? []), row]);
  }
  return ListFinancialPoliciesResponse.parse(policies.map((policy) => ({
    ...policy,
    vendorOverrides: (overridesByPolicy.get(policy.id) ?? []).map(({ override, storeName }) => ({
      storeId: override.storeId,
      storeName,
      commissionRateBps: override.commissionRateBps,
      agreementReference: override.agreementReference,
      approvedBy: override.approvedBy,
      effectiveAt: override.effectiveAt,
    })),
  })));
}

router.get("/admin/financial-policies", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  res.json(await policyRows());
});

router.post("/admin/financial-policies", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const parsed = CreateFinancialPolicyDraftBody.safeParse(req.body);
  if (!parsed.success) throw new Refusal(400, "Check the commission and change reason");
  const input = parsed.data;
  const actor = res.locals.user as AppUser;
  const reason = input.changeReason.trim();
  if (reason.length < 8) throw new Refusal(400, "Explain why this draft is being created");

  const overrideIds = input.vendorOverrides.map((override) => override.storeId);
  if (new Set(overrideIds).size !== overrideIds.length) {
    throw new Refusal(400, "Each vendor can have only one override in a policy version");
  }
  if (overrideIds.length) {
    const stores = await db.select({ id: storesTable.id, status: storesTable.status })
      .from(storesTable).where(inArray(storesTable.id, overrideIds));
    if (stores.length !== overrideIds.length || stores.some((store) => store.status !== "approved")) {
      throw new Refusal(400, "Commission exceptions require an existing approved store");
    }
  }

  const created = await db.transaction(async (tx) => {
    const [policy] = await tx.insert(financialPolicyVersionsTable).values({
      status: "draft",
      commissionRateBps: input.commissionRateBps,
      changeReason: reason,
      createdBy: actor.id,
    }).returning();
    if (!policy) throw new Refusal(500, "The policy draft was not created");

    if (input.vendorOverrides.length) {
      await tx.insert(vendorCommissionOverridesTable).values(input.vendorOverrides.map((override) => ({
        policyVersionId: policy.id,
        storeId: override.storeId,
        commissionRateBps: override.commissionRateBps,
        agreementReference: override.agreementReference.trim(),
      })));
    }
    await tx.insert(auditLogsTable).values({
      actorUserId: actor.id,
      action: "financial_policy.draft_created",
      detail: `Policy ${policy.id}; vendor overrides ${input.vendorOverrides.length}`,
    });
    return policy;
  });

  const response = (await policyRows()).find((policy) => policy.id === created.id);
  if (!response) throw new Refusal(500, "The policy draft could not be loaded");
  res.status(201).json(CreateFinancialPolicyDraftResponse.parse(response));
}));

router.post("/admin/financial-policies/:policyId/activate", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const params = ActivateFinancialPolicyParams.safeParse(req.params);
  const body = ActivateFinancialPolicyBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Use a valid policy and effective date");
  const actor = res.locals.user as AppUser;
  const policyId = params.data.policyId;
  const effectiveAt = new Date(body.data.effectiveAt);
  if (!Number.isFinite(effectiveAt.getTime())) throw new Refusal(400, "Use a valid effective date");

  try {
    const activated = await db.transaction(async (tx) => {
      const [draft] = await tx.select().from(financialPolicyVersionsTable)
        .where(eq(financialPolicyVersionsTable.id, policyId)).for("update");
      if (!draft) throw new Refusal(404, "Financial policy not found");
      if (draft.status !== "draft") throw new Refusal(409, "Only a draft policy can be activated");
      if (draft.commissionRateBps === null) {
        throw new Refusal(409, "Set an agreed commission rate before activating this policy");
      }
      if (effectiveAt.getTime() < Date.now() - 60_000) {
        throw new Refusal(400, "The effective date cannot be in the past");
      }
      if (effectiveAt.getTime() > Date.now() + 60_000) {
        throw new Refusal(400, "Future-dated policy activation is not supported; choose the current time");
      }

      const overrides = await tx.select().from(vendorCommissionOverridesTable)
        .where(eq(vendorCommissionOverridesTable.policyVersionId, policyId));
      if (overrides.some((override) => !override.agreementReference.trim())) {
        throw new Refusal(409, "Every vendor exception needs an agreement reference");
      }

      await tx.update(financialPolicyVersionsTable).set({ status: "retired" })
        .where(eq(financialPolicyVersionsTable.status, "active"));
      if (overrides.length) {
        await tx.update(vendorCommissionOverridesTable).set({
          approvedBy: actor.id,
          effectiveAt,
        }).where(eq(vendorCommissionOverridesTable.policyVersionId, policyId));
      }
      const [active] = await tx.update(financialPolicyVersionsTable).set({
        status: "active",
        approvedBy: actor.id,
        approvedAt: new Date(),
        effectiveAt,
      }).where(and(
        eq(financialPolicyVersionsTable.id, policyId),
        eq(financialPolicyVersionsTable.status, "draft"),
      )).returning();
      if (!active) throw new Refusal(409, "The policy changed before it could be activated");

      await tx.insert(auditLogsTable).values({
        actorUserId: actor.id,
        action: "financial_policy.activated",
        detail: `Policy ${policyId}; effective ${effectiveAt.toISOString()}`,
      });
      return active;
    });
    const response = (await policyRows()).find((policy) => policy.id === activated.id);
    if (!response) throw new Refusal(500, "The activated policy could not be loaded");
    res.json(ActivateFinancialPolicyResponse.parse(response));
  } catch (error) {
    if (error instanceof Refusal) throw error;
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      throw new Refusal(409, "Another policy was activated at the same time; reload and try again");
    }
    throw error;
  }
}));

router.get("/admin/delivery-partners", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db.select({
    id: deliveryPartnersTable.id,
    name: deliveryPartnersTable.name,
    status: deliveryPartnersTable.status,
    createdAt: deliveryPartnersTable.createdAt,
    updatedAt: deliveryPartnersTable.updatedAt,
  }).from(deliveryPartnersTable)
    .orderBy(desc(deliveryPartnersTable.createdAt), desc(deliveryPartnersTable.id));
  res.json(ListDeliveryPartnersResponse.parse(rows));
});

router.post("/admin/delivery-partners", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const parsed = CreateDeliveryPartnerBody.safeParse(req.body);
  if (!parsed.success) throw new Refusal(400, "Enter a delivery partner name");
  const actor = res.locals.user as AppUser;
  const [partner] = await db.insert(deliveryPartnersTable).values({
    name: parsed.data.name.trim(),
    createdBy: actor.id,
  }).returning({
    id: deliveryPartnersTable.id,
    name: deliveryPartnersTable.name,
    status: deliveryPartnersTable.status,
    createdAt: deliveryPartnersTable.createdAt,
    updatedAt: deliveryPartnersTable.updatedAt,
  });
  if (!partner) throw new Refusal(500, "The delivery partner was not created");
  await db.insert(auditLogsTable).values({
    actorUserId: actor.id,
    action: "delivery_partner.created",
    detail: `Delivery partner ${partner.id}`,
  });
  res.status(201).json(CreateDeliveryPartnerResponse.parse(partner));
}));

router.get("/admin/store-delivery-policies", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db.select({
    store: storesTable,
    policy: storeDeliveryPoliciesTable,
  }).from(storesTable)
    .leftJoin(storeDeliveryPoliciesTable, eq(storesTable.id, storeDeliveryPoliciesTable.storeId))
    .where(eq(storesTable.offersDelivery, true))
    .orderBy(storesTable.name, storesTable.id);
  res.json(ListStoreDeliveryPoliciesResponse.parse(rows.map(({ store, policy }) => ({
    id: policy?.id ?? null,
    storeId: store.id,
    storeName: store.name,
    offersDelivery: store.offersDelivery,
    responsibleParty: policy?.responsibleParty ?? null,
    deliveryPartnerId: policy?.deliveryPartnerId ?? null,
    coordinationFeeCents: policy?.coordinationFeeCents ?? null,
    effectiveAt: policy?.effectiveAt ?? null,
    updatedAt: policy?.updatedAt ?? null,
  }))));
});

router.put("/admin/stores/:storeId/delivery-policy", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const params = UpdateStoreDeliveryPolicyParams.safeParse(req.params);
  const body = UpdateStoreDeliveryPolicyBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Check the store delivery policy");
  const actor = res.locals.user as AppUser;
  const storeId = parseId(params.data.storeId);
  const [store] = await db.select().from(storesTable).where(eq(storesTable.id, storeId)).limit(1);
  if (!store) throw new Refusal(404, "Store not found");
  if (!store.offersDelivery) throw new Refusal(409, "This store does not offer delivery");

  const input = body.data;
  if (input.responsibleParty === "delivery_partner") {
    if (input.deliveryPartnerId === null) throw new Refusal(400, "Choose the delivery partner");
    const [partner] = await db.select().from(deliveryPartnersTable).where(and(
      eq(deliveryPartnersTable.id, input.deliveryPartnerId),
      eq(deliveryPartnersTable.status, "active"),
    )).limit(1);
    if (!partner) throw new Refusal(400, "Choose an active delivery partner");
  } else if (input.deliveryPartnerId !== null) {
    throw new Refusal(400, "A delivery partner is required only for partner-managed delivery");
  }

  const coordinationFeeCents = input.responsibleParty === "delivery_partner"
    ? input.coordinationFeeCents
    : 0;
  const now = new Date();
  const [policy] = await db.insert(storeDeliveryPoliciesTable).values({
    storeId,
    responsibleParty: input.responsibleParty,
    deliveryPartnerId: input.deliveryPartnerId,
    coordinationFeeCents,
    effectiveAt: now,
    updatedBy: actor.id,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: storeDeliveryPoliciesTable.storeId,
    set: {
      responsibleParty: input.responsibleParty,
      deliveryPartnerId: input.deliveryPartnerId,
      coordinationFeeCents,
      effectiveAt: now,
      updatedBy: actor.id,
      updatedAt: now,
    },
  }).returning();
  if (!policy) throw new Refusal(500, "The delivery policy was not saved");
  await db.insert(auditLogsTable).values({
    actorUserId: actor.id,
    action: "store_delivery_policy.updated",
    detail: `Store ${storeId}; responsible party ${input.responsibleParty}`,
  });
  res.json(UpdateStoreDeliveryPolicyResponse.parse({
    id: policy.id,
    storeId: store.id,
    storeName: store.name,
    offersDelivery: store.offersDelivery,
    responsibleParty: policy.responsibleParty,
    deliveryPartnerId: policy.deliveryPartnerId,
    coordinationFeeCents: policy.coordinationFeeCents,
    effectiveAt: policy.effectiveAt,
    updatedAt: policy.updatedAt,
  }));
}));

export default router;
