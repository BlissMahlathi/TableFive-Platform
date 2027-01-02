import { eq } from "drizzle-orm";
import {
  db,
  productsTable,
  vendorApplicationsTable,
  vendorDirectTransferAccountsTable,
  vendorPayoutAccountsTable,
} from "@workspace/db";
import { GetVendorOnboardingResponse } from "@workspace/api-zod";
import { buildOnboardingChecklist, payoutForResponse, type StoreRow } from "./vendorOnboardingPolicy";
import { directTransferFeatureEnabled } from "./manualTransferPolicy";

export * from "./vendorOnboardingPolicy";

export async function onboardingState(store: StoreRow) {
  const [application] = store.ownerUserId
    ? await db.select().from(vendorApplicationsTable).where(eq(vendorApplicationsTable.userId, store.ownerUserId)).limit(1)
    : [];
  const directTransferEnabled = directTransferFeatureEnabled();
  const [products, payout, transferAccounts] = await Promise.all([
    db.select({ isPublished: productsTable.isPublished, isAvailable: productsTable.isAvailable })
      .from(productsTable).where(eq(productsTable.storeId, store.id)),
    db.select().from(vendorPayoutAccountsTable).where(eq(vendorPayoutAccountsTable.storeId, store.id)).limit(1),
    directTransferEnabled
      ? db.select({ status: vendorDirectTransferAccountsTable.status })
        .from(vendorDirectTransferAccountsTable)
        .where(eq(vendorDirectTransferAccountsTable.storeId, store.id)).limit(1)
      : Promise.resolve([]),
  ]);
  return GetVendorOnboardingResponse.parse({
    storeId: store.id,
    storeName: store.name,
    storeSlug: store.slug,
    setupStatus: store.setupStatus,
    activatedAt: store.activatedAt,
    checklist: buildOnboardingChecklist(store, application, products, payout[0], transferAccounts[0], directTransferEnabled),
    payout: payout[0] ? payoutForResponse(payout[0]) : null,
  });
}
