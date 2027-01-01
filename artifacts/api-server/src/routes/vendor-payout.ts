import { randomUUID } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, eq } from "drizzle-orm";
import { auditLogsTable, db, storesTable, vendorPayoutAccountsTable } from "@workspace/db";
import { requireUser, type AppUser } from "../middlewares/auth";
import {
  PaystackError, createVendorSubaccount, listSouthAfricanBanks, validateSouthAfricanAccount,
} from "../lib/paystack";
import {
  canAccessPayoutSetup, canSubmitBankDetails, normalizeBankAccountSubmission,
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
type Payout = typeof vendorPayoutAccountsTable.$inferSelect;

function configuredCommissionRate(): number | null {
  const raw = process.env.TABLEFIVE_VENDOR_COMMISSION_PERCENT;
  if (!raw?.trim()) return null;
  const rate = Number(raw);
  return Number.isFinite(rate) && rate >= 0 && rate <= 100 ? rate : null;
}

const setupEnabled = () =>
  process.env.TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED === "true"
  && process.env.PAYSTACK_SPLIT_SETTLEMENT_ENABLED === "true"
  && configuredCommissionRate() !== null;

async function ownStore(user: AppUser): Promise<Store> {
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const stores = await db.select().from(storesTable)
    .where(eq(storesTable.ownerUserId, user.id)).orderBy(asc(storesTable.id));
  const store = stores.find((item) => item.status === "approved");
  if (!store) throw new Refusal(403, "An approved vendor application is required");
  return store;
}

async function currentPayout(storeId: number): Promise<Payout | undefined> {
  const [payout] = await db.select().from(vendorPayoutAccountsTable)
    .where(eq(vendorPayoutAccountsTable.storeId, storeId)).limit(1);
  return payout;
}

function payoutState(store: Store, payout: Payout | undefined) {
  return {
    storeId: store.id,
    status: payout?.status ?? "not_started",
    accountHolderName: payout?.accountHolderName ?? null,
    reviewMessage: payout?.reviewMessage ?? null,
    hasSubaccount: Boolean(payout?.providerReference.startsWith("ACCT_")),
    setupEnabled: setupEnabled(),
    canSubmit: setupEnabled() && canSubmitBankDetails(store, payout),
  };
}

function ensureSetupEnabled(): void {
  if (!setupEnabled()) {
    throw new Refusal(503, "Vendor payout setup is disabled until settlement and commission configuration are approved");
  }
}

type ValidBankSubmission = Exclude<ReturnType<typeof normalizeBankAccountSubmission>, string>;

async function validateSubmission(input: ValidBankSubmission) {
  const validation = await validateSouthAfricanAccount({
    bankCode: input.bankCode,
    accountNumber: input.accountNumber,
    accountHolderName: input.accountHolderName,
    accountType: input.accountType,
    documentType: input.documentType,
    documentNumber: input.documentNumber,
  });
  if (!validation.verified) {
    throw new Refusal(422, validation.verificationMessage || "The bank account could not be verified");
  }
  return validation;
}

router.get("/vendor/payout/banks", requireUser, withRefusal(async (_req, res) => {
  const store = await ownStore(res.locals.user as AppUser);
  if (!canAccessPayoutSetup(store)) throw new Refusal(403, "Payout setup is only available after approval");
  ensureSetupEnabled();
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

router.get("/vendor/payout", requireUser, withRefusal(async (_req, res) => {
  const store = await ownStore(res.locals.user as AppUser);
  if (!canAccessPayoutSetup(store)) throw new Refusal(403, "Payout setup is only available after approval");
  res.json(payoutState(store, await currentPayout(store.id)));
}));

router.post("/vendor/payout/validate-account", requireUser, withRefusal(async (req, res) => {
  const store = await ownStore(res.locals.user as AppUser);
  const parsed = normalizeBankAccountSubmission(req.body);
  if (typeof parsed === "string") throw new Refusal(400, parsed);
  const payout = await currentPayout(store.id);
  if (!canSubmitBankDetails(store, payout)) {
    throw new Refusal(409, "A payout request already exists; contact the review team before changing details");
  }
  ensureSetupEnabled();
  const validation = await validateSubmission(parsed);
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

router.post("/vendor/payout/setup", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const parsed = normalizeBankAccountSubmission(req.body);
  if (typeof parsed === "string") throw new Refusal(400, parsed);
  const store = await ownStore(user);
  const existing = await currentPayout(store.id);
  if (!canSubmitBankDetails(store, existing)) {
    throw new Refusal(409, "A payout request already exists; contact the review team before changing details");
  }
  ensureSetupEnabled();
  const validation = await validateSubmission(parsed);

  // Reserve one request per store before creating the provider subaccount.
  // If Paystack times out after accepting the request, the pending row prevents
  // a retry from silently creating a second subaccount.
  const reservation = `PAYOUT-${store.id}-${randomUUID()}`;
  const reserved = await db.transaction(async (tx) => {
    const [lockedStore] = await tx.select().from(storesTable)
      .where(eq(storesTable.id, store.id)).for("update");
    if (!lockedStore || lockedStore.status !== "approved") {
      throw new Refusal(409, "The store is no longer eligible for payout setup");
    }
    const [lockedPayout] = await tx.select().from(vendorPayoutAccountsTable)
      .where(eq(vendorPayoutAccountsTable.storeId, store.id)).for("update");
    if (!canSubmitBankDetails(lockedStore, lockedPayout)) {
      throw new Refusal(409, "A payout request already exists; contact the review team before changing details");
    }
    const values = {
      storeId: store.id,
      provider: "paystack",
      providerReference: reservation,
      status: "pending_verification" as const,
      accountHolderName: parsed.accountHolderName,
      accountHolderVerifiedAt: null,
      reviewMessage: null,
      updatedAt: new Date(),
    };
    if (lockedPayout) {
      const [updated] = await tx.update(vendorPayoutAccountsTable)
        .set(values).where(eq(vendorPayoutAccountsTable.id, lockedPayout.id)).returning();
      return updated!;
    }
    const [created] = await tx.insert(vendorPayoutAccountsTable).values(values).returning();
    return created!;
  });

  let subaccount;
  try {
    subaccount = await createVendorSubaccount({
      businessName: store.name,
      bankCode: parsed.bankCode,
      accountNumber: parsed.accountNumber,
      // The marketplace commission and split settlement remain disabled until
      // the commercial model is explicitly configured.
      percentageCharge: configuredCommissionRate()!,
      contactEmail: store.contactEmail,
      contactName: store.ownerName,
      contactPhone: store.whatsappNumber,
      description: `${store.name} TableFive vendor payouts`,
    });
  } catch {
    await db.update(vendorPayoutAccountsTable).set({
      status: "action_required",
      reviewMessage: "Provider setup did not complete. Contact TableFive before retrying.",
      updatedAt: new Date(),
    }).where(eq(vendorPayoutAccountsTable.id, reserved.id));
    throw new Refusal(503, "Payout setup did not complete. Contact TableFive before retrying.");
  }

  const updated = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(vendorPayoutAccountsTable)
      .where(eq(vendorPayoutAccountsTable.id, reserved.id)).for("update");
    if (!locked || locked.providerReference !== reservation || locked.status !== "pending_verification") {
      throw new Refusal(409, "Payout setup changed while Paystack was processing the request");
    }
    const [row] = await tx.update(vendorPayoutAccountsTable).set({
      providerReference: subaccount.subaccountCode,
      accountHolderVerifiedAt: new Date(),
      reviewMessage: null,
      updatedAt: new Date(),
    }).where(eq(vendorPayoutAccountsTable.id, locked.id)).returning();
    await tx.insert(auditLogsTable).values({
      actorUserId: user.id,
      action: "vendor_payout.subaccount_created",
      detail: `${store.name} (store ${store.id})`,
    });
    return row!;
  });

  res.json({
    ...payoutState(store, updated),
    validation: { verified: validation.verified, message: validation.verificationMessage },
    settlementEnabled: false,
  });
}));

export default router;
