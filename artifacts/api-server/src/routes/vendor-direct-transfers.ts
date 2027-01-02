import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, eq } from "drizzle-orm";
import {
  ListAdminVendorDirectTransferAccountsResponse,
  ReviewVendorDirectTransferAccountBody,
  ReviewVendorDirectTransferAccountParams,
  ReviewVendorDirectTransferAccountResponse,
  SaveVendorDirectTransferAccountBody,
  SaveVendorDirectTransferAccountResponse,
  GetVendorDirectTransferAccountResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  storesTable,
  vendorDirectTransferAccountsTable,
  vendorOrderTransfersTable,
} from "@workspace/db";
import { directTransferFeatureEnabled, isSameManualTransferAccount, normalizeManualTransferAccount } from "../lib/manualTransferPolicy";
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

async function ownApprovedStore(user: AppUser) {
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const [store] = await db.select().from(storesTable).where(and(
    eq(storesTable.ownerUserId, user.id),
    eq(storesTable.status, "approved"),
  )).orderBy(asc(storesTable.id)).limit(1);
  if (!store) throw new Refusal(403, "An approved vendor store is required");
  return store;
}

function accountForResponse(
  account: typeof vendorDirectTransferAccountsTable.$inferSelect,
  storeName: string,
) {
  return {
    ...account,
    storeName,
  };
}

router.get("/vendor/direct-transfer-account", requireUser, withRefusal(async (_req, res) => {
  if (!directTransferFeatureEnabled()) {
    res.json(GetVendorDirectTransferAccountResponse.parse({ enabled: false, account: null }));
    return;
  }
  const store = await ownApprovedStore(res.locals.user as AppUser);
  const [account] = await db.select().from(vendorDirectTransferAccountsTable)
    .where(eq(vendorDirectTransferAccountsTable.storeId, store.id)).limit(1);
  res.json(GetVendorDirectTransferAccountResponse.parse({
    enabled: true,
    account: account ? accountForResponse(account, store.name) : null,
  }));
}));

router.put("/vendor/direct-transfer-account", requireUser, withRefusal(async (req, res) => {
  if (!directTransferFeatureEnabled()) throw new Refusal(503, "Manual bank transfer setup is not enabled");
  const input = SaveVendorDirectTransferAccountBody.safeParse(req.body);
  if (!input.success) throw new Refusal(400, "Check the bank transfer details");
  const normalized = normalizeManualTransferAccount(input.data);
  if (typeof normalized === "string") throw new Refusal(400, normalized);

  const user = res.locals.user as AppUser;
  const store = await ownApprovedStore(user);
  const saved = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(vendorDirectTransferAccountsTable)
      .where(eq(vendorDirectTransferAccountsTable.storeId, store.id))
      .for("update")
      .limit(1);

    if (existing) {
      const [pendingTransfer] = await tx.select({ id: vendorOrderTransfersTable.id })
        .from(vendorOrderTransfersTable)
        .where(and(
          eq(vendorOrderTransfersTable.storeId, store.id),
          eq(vendorOrderTransfersTable.status, "pending"),
        ))
        .for("update")
        .limit(1);
      if (pendingTransfer) {
        throw new Refusal(409, "Bank details cannot change while a customer transfer is pending");
      }

      if (existing.status === "approved" && isSameManualTransferAccount(existing, normalized)) {
        return existing;
      }
      if (existing.status === "pending_review" && isSameManualTransferAccount(existing, normalized)) {
        return existing;
      }
    }

    const now = new Date();
    const values = {
      ...normalized,
      status: "pending_review" as const,
      reviewMessage: null,
      reviewedByUserId: null,
      reviewedAt: null,
      updatedAt: now,
    };
    const [account] = existing
      ? await tx.update(vendorDirectTransferAccountsTable).set(values)
        .where(eq(vendorDirectTransferAccountsTable.id, existing.id)).returning()
      : await tx.insert(vendorDirectTransferAccountsTable).values({
        storeId: store.id,
        ...values,
      }).onConflictDoUpdate({
        target: vendorDirectTransferAccountsTable.storeId,
        set: values,
      }).returning();
    if (!account) throw new Refusal(500, "Bank transfer details were not saved");
    await tx.insert(auditLogsTable).values({
      actorUserId: user.id,
      action: "vendor_direct_transfer_account.submitted",
      detail: `Store ${store.id}; transfer account ${account.id} is awaiting administrator review`,
    });
    return account;
  });

  res.json(SaveVendorDirectTransferAccountResponse.parse({
    enabled: true,
    account: accountForResponse(saved, store.name),
  }));
}));

router.get("/admin/vendor-direct-transfer-accounts", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  if (!directTransferFeatureEnabled()) {
    res.json(ListAdminVendorDirectTransferAccountsResponse.parse({ enabled: false, accounts: [] }));
    return;
  }
  const rows = await db.select({
    account: vendorDirectTransferAccountsTable,
    storeName: storesTable.name,
  }).from(vendorDirectTransferAccountsTable)
    .innerJoin(storesTable, eq(vendorDirectTransferAccountsTable.storeId, storesTable.id))
    .orderBy(asc(vendorDirectTransferAccountsTable.status), asc(storesTable.name));
  res.json(ListAdminVendorDirectTransferAccountsResponse.parse({
    enabled: true,
    accounts: rows.map(({ account, storeName }) => accountForResponse(account, storeName)),
  }));
});

router.patch("/admin/vendor-direct-transfer-accounts/:storeId", requireUser, requireAdmin, withRefusal(async (req, res) => {
  if (!directTransferFeatureEnabled()) throw new Refusal(503, "Manual bank transfer setup is not enabled");
  const params = ReviewVendorDirectTransferAccountParams.safeParse(req.params);
  const body = ReviewVendorDirectTransferAccountBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Check the transfer account review");
  if (body.data.status === "action_required" && !body.data.reviewMessage?.trim()) {
    throw new Refusal(400, "Add a review note before requesting changes");
  }

  const actor = res.locals.user as AppUser;
  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx.select({
      account: vendorDirectTransferAccountsTable,
      storeName: storesTable.name,
    }).from(vendorDirectTransferAccountsTable)
      .innerJoin(storesTable, eq(vendorDirectTransferAccountsTable.storeId, storesTable.id))
      .where(eq(vendorDirectTransferAccountsTable.storeId, params.data.storeId))
      .for("update")
      .limit(1);
    if (!existing) throw new Refusal(404, "Transfer account not found");
    if (existing.account.status !== "pending_review") {
      throw new Refusal(409, "Only a pending transfer account can be reviewed");
    }

    const now = new Date();
    const [account] = await tx.update(vendorDirectTransferAccountsTable).set({
      status: body.data.status,
      reviewMessage: body.data.reviewMessage?.trim() || null,
      reviewedByUserId: actor.id,
      reviewedAt: now,
      updatedAt: now,
    }).where(eq(vendorDirectTransferAccountsTable.id, existing.account.id)).returning();
    if (!account) throw new Refusal(404, "Transfer account not found");

    await tx.insert(auditLogsTable).values({
      actorUserId: actor.id,
      action: `vendor_direct_transfer_account.${body.data.status}`,
      detail: `Store ${params.data.storeId}; transfer account ${account.id}`,
    });
    return accountForResponse(account, existing.storeName);
  });

  res.json(ReviewVendorDirectTransferAccountResponse.parse(updated));
}));

export default router;
