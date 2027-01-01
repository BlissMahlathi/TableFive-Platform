import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  auditLogsTable, checkoutsTable, db, ordersTable, storesTable,
} from "@workspace/db";
import { requireAdmin, requireUser, type AppUser } from "../middlewares/auth";
import {
  PaystackError, calculateDynamicSplit, createVendorSubaccount,
  listSouthAfricanBanks, validateSouthAfricanAccount,
} from "../lib/paystack";
import {
  canAccessPayoutSetup, canSubmitBankDetails, canTransitionOnboarding,
  normalizeBankAccountSubmission, type VendorOnboardingStatus,
} from "../lib/vendorPayoutPolicy";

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
      if (error instanceof Refusal) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      if (error instanceof PaystackError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      throw error;
    }
  };
}

type Store = typeof storesTable.$inferSelect;

async function ownStore(user: AppUser): Promise<Store> {
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const stores = await db.select().from(storesTable)
    .where(eq(storesTable.ownerUserId, user.id)).orderBy(asc(storesTable.id));
  const store = stores.find((item) => item.status === "approved");
  if (!store) throw new Refusal(403, "An approved vendor application is required");
  return store;
}

function onboardingStatus(store: Store): VendorOnboardingStatus {
  return store.onboardingStatus;
}

/** Public vendor-safe view: deliberately omits commissionRate and bank details. */
function payoutStateFor(store: Store) {
  return {
    storeId: store.id,
    onboardingStatus: store.onboardingStatus,
    payoutVerified: store.payoutVerified,
    payoutVerificationStatus: store.payoutVerificationStatus,
    subaccountCode: store.payoutVerified ? store.subaccountCode : null,
    canSubmit: canSubmitBankDetails(store),
  };
}

// ---- Bank list (approved vendors only) ----

router.get("/vendor/payout/banks", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  const store = await ownStore(user);
  if (!canAccessPayoutSetup(store)) {
    throw new Refusal(403, "Payout setup is only available after your application is approved");
  }
  const banks = await listSouthAfricanBanks();
  res.json({
    banks: banks.map((bank) => ({
      name: bank.name,
      code: bank.code,
      type: bank.type,
      supportedTypes: bank.supportedTypes,
      verificationSupported: bank.supportedTypes.length > 0,
    })),
  });
}));

// ---- Payout status ----

router.get("/vendor/payout", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  const store = await ownStore(user);
  if (!canAccessPayoutSetup(store)) {
    throw new Refusal(403, "Payout setup is only available after your application is approved");
  }
  res.json(payoutStateFor(store));
}));

// ---- Validate bank account (client-side submit button helper) ----

router.post("/vendor/payout/validate-account", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const store = await ownStore(user);
  if (!canSubmitBankDetails(store)) {
    throw new Refusal(403, "Your application must be approved before you can verify banking details");
  }
  const parsed = normalizeBankAccountSubmission(req.body);
  if (typeof parsed === "string") throw new Refusal(400, parsed);

  const validation = await validateSouthAfricanAccount({
    bankCode: parsed.bankCode,
    accountNumber: parsed.accountNumber,
    accountHolderName: parsed.accountHolderName,
    accountType: parsed.accountType,
    documentType: parsed.documentType,
    documentNumber: parsed.documentNumber,
  });
  res.json({
    verified: validation.verified,
    message: validation.verificationMessage,
    checks: {
      accountHolderMatch: validation.accountHolderMatch,
      accountOpen: validation.accountOpen,
      accountAcceptsCredits: validation.accountAcceptsCredits,
      accountAcceptsDebits: validation.accountAcceptsDebits,
    },
  });
}));

// ---- Submit banking details -> validate -> create subaccount ----

router.post("/vendor/payout/setup", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const parsed = normalizeBankAccountSubmission(req.body);
  if (typeof parsed === "string") throw new Refusal(400, parsed);

  const store = await ownStore(user);
  if (!canSubmitBankDetails(store)) {
    throw new Refusal(403, "Your application must be approved before you can submit banking details");
  }

  const current = onboardingStatus(store);
  if (current !== "approved" && !canTransitionOnboarding(current, "verification_pending")) {
    throw new Refusal(409, "Your payout details cannot be updated right now");
  }

  // Validate before creating the subaccount; the raw number is never persisted.
  const validation = await validateSouthAfricanAccount({
    bankCode: parsed.bankCode,
    accountNumber: parsed.accountNumber,
    accountHolderName: parsed.accountHolderName,
    accountType: parsed.accountType,
    documentType: parsed.documentType,
    documentNumber: parsed.documentNumber,
  });

  if (!validation.verified) {
    throw new Refusal(422, validation.verificationMessage || "The bank account could not be verified");
  }

  const subaccount = await createVendorSubaccount({
    businessName: store.name,
    bankCode: parsed.bankCode,
    accountNumber: parsed.accountNumber,
    percentageCharge: Number(store.commissionRate),
    contactEmail: store.contactEmail,
    contactName: store.ownerName,
    contactPhone: store.whatsappNumber,
    description: `${store.name} TableFive vendor payouts`,
  });

  const updated = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(storesTable)
      .where(eq(storesTable.id, store.id)).for("update");
    if (!locked) throw new Refusal(404, "Store not found");
    if (!canSubmitBankDetails(locked)) {
      throw new Refusal(409, "Your payout setup is no longer accepting changes");
    }

    // approved -> payout_setup -> verification_pending are the required
    // sequential states. The DB trigger allows one step at a time.
    if (locked.onboardingStatus === "approved") {
      await tx.update(storesTable).set({ onboardingStatus: "payout_setup" })
        .where(eq(storesTable.id, locked.id));
    }

    // Any new bank details reset verification; the vendor is not paid out
    // until an administrator (or the verification flow) confirms the change.
    const [row] = await tx.update(storesTable).set({
      onboardingStatus: "verification_pending",
      subaccountCode: subaccount.subaccountCode,
      payoutVerified: false,
      payoutVerificationStatus: "pending",
    }).where(eq(storesTable.id, locked.id)).returning();

    await tx.insert(auditLogsTable).values({
      actorUserId: user.id,
      action: "vendor_payout.details_submitted",
      // Never log the account number. Only the provider reference is safe.
      detail: `${store.name} (store ${store.id}) subaccount ${subaccount.subaccountCode}`,
    });
    return row!;
  });

  res.json({
    ...payoutStateFor(updated),
    validation: {
      verified: validation.verified,
      message: validation.verificationMessage,
    },
  });
}));

// ---- Admin verification of payout (optional manual approval) ----

router.patch("/admin/vendor-onboarding/:storeId/payout-verify", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const storeId = Number(req.params.storeId);
  if (!Number.isInteger(storeId) || storeId < 1) throw new Refusal(404, "Store not found");
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const action = raw.action;
  const message = typeof raw.message === "string" ? raw.message.trim().slice(0, 1000) : "";
  if (action !== "approve" && action !== "request_changes") {
    throw new Refusal(400, "Choose approve or request_changes");
  }
  if (action === "request_changes" && !message) {
    throw new Refusal(400, "Add a note explaining what the vendor must change");
  }
  const actor = res.locals.user as AppUser;
  const [store] = await db.select().from(storesTable).where(eq(storesTable.id, storeId)).limit(1);
  if (!store) throw new Refusal(404, "Store not found");
  if (!store.subaccountCode) throw new Refusal(409, "The vendor has not submitted banking details yet");

  const [updated] = await db.update(storesTable).set({
    payoutVerified: action === "approve",
    payoutVerificationStatus: action === "approve" ? "verified" : "action_required",
    onboardingStatus: action === "approve" ? "active" : "payout_setup",
  }).where(eq(storesTable.id, store.id)).returning();

  await db.insert(auditLogsTable).values({
    actorUserId: actor.id,
    action: `vendor_payout.${action === "approve" ? "verified" : "changes_requested"}`,
    detail: `${store.name} (store ${store.id})${message ? `: ${message}` : ""}`,
  });
  res.json(payoutStateFor(updated!));
}));

// ---- Dynamic multi-split payload for a checkout ----

router.post("/checkout/split", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const checkoutId = Number(raw.checkoutId);
  if (!Number.isInteger(checkoutId) || checkoutId < 1) throw new Refusal(400, "Choose a checkout");

  const [checkout] = await db.select().from(checkoutsTable).where(and(
    eq(checkoutsTable.id, checkoutId),
    eq(checkoutsTable.customerUserId, user.id),
  ));
  if (!checkout) throw new Refusal(404, "Checkout not found");

  const orders = await db.select({
    storeId: ordersTable.storeId,
    subtotalCents: ordersTable.subtotalCents,
  }).from(ordersTable).where(eq(ordersTable.checkoutId, checkout.id));

  if (!orders.length) throw new Refusal(409, "This checkout has no vendor orders");
  const storeIds = [...new Set(orders.map((order) => order.storeId))];
  const stores = await db.select().from(storesTable).where(inArray(storesTable.id, storeIds));

  const missingPayout = stores.filter((store) => !store.payoutVerified || !store.subaccountCode);
  if (missingPayout.length) {
    throw new Refusal(409, `Payout setup is incomplete for: ${missingPayout.map((s) => s.name).join(", ")}`);
  }

  const vendors = orders.map((order) => {
    const store = stores.find((item) => item.id === order.storeId)!;
    return {
      storeId: store.id,
      subaccountCode: store.subaccountCode!,
      foodSubtotalCents: order.subtotalCents,
      commissionRate: Number(store.commissionRate),
    };
  });

  const { split, shares, platformCommissionCents } = calculateDynamicSplit({
    reference: `${checkout.reference}-SPLIT`,
    name: `TableFive checkout ${checkout.reference}`,
    vendors,
  });

  res.json({
    checkoutId: checkout.id,
    reference: checkout.reference,
    totalCents: checkout.totalCents,
    deliveryFeeCents: checkout.deliveryFeeCents,
    platformCommissionCents,
    shares,
    split,
  });
}));

export default router;
