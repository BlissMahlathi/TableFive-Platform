import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, ne } from "drizzle-orm";
import {
  auditLogsTable, db, productsTable, storesTable, usersTable, vendorApplicationDocumentsTable,
  vendorApplicationsTable, vendorDocumentRequirementsTable, vendorPayoutAccountsTable,
  vendorDirectTransferAccountsTable,
} from "@workspace/db";
import {
  ListAdminVendorOnboardingResponse, ReviewVendorPayoutBody, ReviewVendorPayoutParams,
  ReviewVendorPayoutResponse, type AdminVendorOnboarding,
} from "@workspace/api-zod";
import { requireAdmin, requireUser, type AppUser } from "../middlewares/auth";
import { vendorPayoutOperationsEnabled } from "../lib/vendorPayoutPolicy";
import { directTransferFeatureEnabled } from "../lib/manualTransferPolicy";
import {
  buildOnboardingChecklist, onboardingState, payoutForResponse, type StoreRow,
} from "../lib/vendorOnboarding";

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

async function ownStore(user: AppUser): Promise<StoreRow> {
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const stores = await db.select().from(storesTable).where(eq(storesTable.ownerUserId, user.id));
  const store = stores.find((item) => item.status === "approved");
  if (!store) throw new Refusal(403, "An approved vendor store is required");
  return store;
}

function storeId(value: unknown): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw new Refusal(404, "Store not found");
  return id;
}

router.get("/vendor/onboarding", requireUser, withRefusal(async (_req, res) => {
  res.json(await onboardingState(await ownStore(res.locals.user as AppUser)));
}));

router.post("/vendor/onboarding/ready", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  const store = await ownStore(user);
  const state = await onboardingState(store);
  if (state.checklist.missing.length) {
    throw new Refusal(409, `Complete the onboarding checklist: ${state.checklist.missing.join("; ")}`);
  }
  if (store.setupStatus === "active") {
    res.json(state);
    return;
  }
  const [updated] = await db.update(storesTable).set({ setupStatus: "ready_for_activation" })
    .where(eq(storesTable.id, store.id)).returning();
  await db.insert(auditLogsTable).values({
    actorUserId: user.id,
    action: "vendor_store.ready_for_activation",
    detail: `${store.name} (store ${store.id})`,
  });
  res.json(await onboardingState(updated!));
}));

router.post("/vendor/onboarding/activate", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  const store = await ownStore(user);
  if (store.setupStatus === "active") {
    res.json(await onboardingState(store));
    return;
  }
  if (store.setupStatus !== "ready_for_activation") {
    throw new Refusal(409, "Check the onboarding checklist and mark the store ready first");
  }
  const state = await onboardingState(store);
  if (state.checklist.missing.length) {
    throw new Refusal(409, `The store is not ready: ${state.checklist.missing.join("; ")}`);
  }
  const now = new Date();
  const [updated] = await db.update(storesTable).set({ setupStatus: "active", activatedAt: now })
    .where(eq(storesTable.id, store.id)).returning();
  await db.insert(auditLogsTable).values({
    actorUserId: user.id,
    action: "vendor_store.activated",
    detail: `${store.name} (store ${store.id})`,
  });
  res.json(await onboardingState(updated!));
}));

router.get("/admin/vendor-onboarding", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const directTransferEnabled = directTransferFeatureEnabled();
  const [applicationRows, storeRows, productRows, payoutRows, transferRows, requirements, documents] = await Promise.all([
    db.select({ application: vendorApplicationsTable, applicantName: usersTable.name, applicantEmail: usersTable.email })
      .from(vendorApplicationsTable)
      .innerJoin(usersTable, eq(vendorApplicationsTable.userId, usersTable.id))
      .where(ne(vendorApplicationsTable.status, "draft"))
      .orderBy(desc(vendorApplicationsTable.submittedAt), desc(vendorApplicationsTable.id)),
    db.select({ store: storesTable, ownerName: usersTable.name, ownerEmail: usersTable.email })
      .from(storesTable)
      .leftJoin(usersTable, eq(storesTable.ownerUserId, usersTable.id)),
    db.select({ storeId: productsTable.storeId, isPublished: productsTable.isPublished, isAvailable: productsTable.isAvailable })
      .from(productsTable),
    db.select().from(vendorPayoutAccountsTable),
    directTransferEnabled ? db.select({
      storeId: vendorDirectTransferAccountsTable.storeId,
      status: vendorDirectTransferAccountsTable.status,
    }).from(vendorDirectTransferAccountsTable) : Promise.resolve([]),
    db.select({ id: vendorDocumentRequirementsTable.id, label: vendorDocumentRequirementsTable.label })
      .from(vendorDocumentRequirementsTable)
      .where(and(eq(vendorDocumentRequirementsTable.isActive, true), eq(vendorDocumentRequirementsTable.isRequired, true))),
    db.select({
      applicationId: vendorApplicationDocumentsTable.applicationId,
      requirementId: vendorApplicationDocumentsTable.requirementId,
      status: vendorApplicationDocumentsTable.status,
    }).from(vendorApplicationDocumentsTable),
  ]);

  const storeByOwner = new Map(storeRows.filter((row) => row.store.ownerUserId).map((row) => [row.store.ownerUserId!, row]));
  const applicationOwners = new Set(applicationRows.map((row) => row.application.userId));
  const productsByStore = new Map<number, Array<{ isPublished: boolean; isAvailable: boolean }>>();
  for (const product of productRows) {
    productsByStore.set(product.storeId, [...(productsByStore.get(product.storeId) ?? []), product]);
  }
  const payoutByStore = new Map(payoutRows.map((payout) => [payout.storeId, payout]));
  const transferStatusByStore = new Map(transferRows.map((transfer) => [transfer.storeId, transfer.status]));
  const rows: AdminVendorOnboarding[] = applicationRows.map(({ application, applicantName, applicantEmail }) => {
    const storeEntry = storeByOwner.get(application.userId);
    const store = storeEntry?.store;
    const payout = store ? payoutByStore.get(store.id) : undefined;
    const missingDocuments = requirements
      .filter((requirement) => !documents.some((document) => document.applicationId === application.id
        && document.requirementId === requirement.id && document.status === "accepted"))
      .map((requirement) => requirement.label);
    return {
      applicationId: application.id,
      storeId: store?.id ?? null,
      storeName: store?.name ?? application.storeName,
      applicantName,
      applicantEmail,
      applicationStatus: application.status,
      setupStatus: store?.setupStatus ?? null,
      payoutStatus: payout?.status ?? "not_started",
      payoutAccountHolderName: payout?.accountHolderName ?? null,
      payoutHasSubaccount: Boolean(payout?.providerReference.startsWith("ACCT_")),
      payoutReviewable: Boolean(payout?.status === "pending_verification"
        && payout.providerReference.startsWith("ACCT_") && payout.accountHolderVerifiedAt),
      settlementReady: vendorPayoutOperationsEnabled(),
      missingDocuments,
      checklist: store ? buildOnboardingChecklist(
        store,
        application,
        productsByStore.get(store.id) ?? [],
        payout,
        transferStatusByStore.has(store.id) ? { status: transferStatusByStore.get(store.id)! } : undefined,
        directTransferEnabled,
      ) : null,
    };
  });

  for (const entry of storeRows) {
    if (!entry.store.ownerUserId || applicationOwners.has(entry.store.ownerUserId)) continue;
    const store = entry.store;
    const payout = payoutByStore.get(store.id);
    rows.push({
      applicationId: null,
      storeId: store.id,
      storeName: store.name,
      applicantName: entry.ownerName,
      applicantEmail: entry.ownerEmail ?? "",
      applicationStatus: null,
      setupStatus: store.setupStatus,
      payoutStatus: payout?.status ?? "not_started",
      payoutAccountHolderName: payout?.accountHolderName ?? null,
      payoutHasSubaccount: Boolean(payout?.providerReference.startsWith("ACCT_")),
      payoutReviewable: Boolean(payout?.status === "pending_verification"
        && payout.providerReference.startsWith("ACCT_") && payout.accountHolderVerifiedAt),
      settlementReady: vendorPayoutOperationsEnabled(),
      missingDocuments: [],
      checklist: buildOnboardingChecklist(
        store,
        undefined,
        productsByStore.get(store.id) ?? [],
        payout,
        transferStatusByStore.has(store.id) ? { status: transferStatusByStore.get(store.id)! } : undefined,
        directTransferEnabled,
      ),
    });
  }
  res.json(ListAdminVendorOnboardingResponse.parse(rows));
});

router.patch("/admin/vendor-onboarding/:storeId/payout", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const params = ReviewVendorPayoutParams.safeParse(req.params);
  const body = ReviewVendorPayoutBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Invalid payout review");
  if (body.data.status === "action_required" && !body.data.reviewMessage?.trim()) {
    throw new Refusal(400, "Add a review note before requesting changes");
  }
  const id = storeId(params.data.storeId);
  const actor = res.locals.user as AppUser;
  const [existing] = await db.select().from(vendorPayoutAccountsTable)
    .where(eq(vendorPayoutAccountsTable.storeId, id)).limit(1);
  if (!existing) throw new Refusal(404, "Payout verification request not found");
  if (existing.status === "verified") {
    throw new Refusal(409, "This payout account is already verified");
  }
  if (body.data.status === "verified") {
    if (existing.status !== "pending_verification") {
      throw new Refusal(409, "Only a pending payout request can be approved");
    }
    if (!existing.providerReference.startsWith("ACCT_") || !existing.accountHolderVerifiedAt) {
      throw new Refusal(409, "A validated Paystack subaccount is required before payout review can approve this vendor");
    }
    if (!vendorPayoutOperationsEnabled()) {
      throw new Refusal(409, "Payout approval is disabled until the settlement and refund configuration is confirmed");
    }
  }
  const now = new Date();
  const [updated] = await db.update(vendorPayoutAccountsTable).set({
    status: body.data.status,
    reviewMessage: body.data.reviewMessage?.trim() || null,
    accountHolderVerifiedAt: body.data.status === "verified" ? now : null,
    updatedAt: now,
  }).where(eq(vendorPayoutAccountsTable.id, existing.id)).returning();
  await db.insert(auditLogsTable).values({
    actorUserId: actor.id,
    action: `vendor_payout.${body.data.status}`,
    detail: `Store ${id}, payout ${existing.id}`,
  });
  res.json(ReviewVendorPayoutResponse.parse(payoutForResponse(updated!)));
}));

export default router;
