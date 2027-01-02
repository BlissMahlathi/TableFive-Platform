import { storesTable, vendorApplicationsTable, vendorPayoutAccountsTable } from "@workspace/db/schema";
import type { VendorApplicationInput, VendorOnboardingChecklist, VendorPayoutAccount } from "@workspace/api-zod";
import { normalizeVendorApplication } from "./vendorApplicationPolicy";
import { vendorPayoutOperationsEnabled } from "./vendorPayoutPolicy";

export type ApplicationRow = typeof vendorApplicationsTable.$inferSelect;
export type StoreRow = typeof storesTable.$inferSelect;
export type PayoutRow = typeof vendorPayoutAccountsTable.$inferSelect;

export const openingDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export const emptyApplicationDraft = {
  storeName: "", description: "", businessType: "", area: "", opensAt: "09:00", closesAt: "17:00",
  prepMinutes: 20, offersDelivery: false, offersCollection: true, deliveryFeeCents: 0,
  ownerName: "", contactEmail: "", whatsappNumber: "", physicalAddress: "", serviceArea: "",
  openingDays: [], deliveryRadiusKm: null, termsAccepted: false,
} as const;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function storedDraft(application: ApplicationRow): Record<string, unknown> {
  return {
    storeName: application.storeName, description: application.description, businessType: application.businessType,
    area: application.area, opensAt: application.opensAt, closesAt: application.closesAt,
    prepMinutes: application.prepMinutes, offersDelivery: application.offersDelivery,
    offersCollection: application.offersCollection, deliveryFeeCents: application.deliveryFeeCents,
    ownerName: application.ownerName, contactEmail: application.contactEmail, whatsappNumber: application.whatsappNumber,
    physicalAddress: application.physicalAddress, serviceArea: application.serviceArea,
    openingDays: application.openingDays, deliveryRadiusKm: application.deliveryRadiusKm,
    termsAccepted: Boolean(application.termsAcceptedAt),
  };
}

export function applicationForResponse(application: ApplicationRow) {
  const { draftData, ...row } = application;
  const draft = draftData ? record(draftData) : {};
  return { ...row, ...storedDraft(application), ...draft, termsAcceptedAt: application.termsAcceptedAt };
}

export function placeholderApplicationValues() {
  return {
    storeName: emptyApplicationDraft.storeName, description: emptyApplicationDraft.description,
    businessType: emptyApplicationDraft.businessType, area: emptyApplicationDraft.area,
    opensAt: emptyApplicationDraft.opensAt, closesAt: emptyApplicationDraft.closesAt,
    prepMinutes: emptyApplicationDraft.prepMinutes, offersDelivery: emptyApplicationDraft.offersDelivery,
    offersCollection: emptyApplicationDraft.offersCollection, deliveryFeeCents: emptyApplicationDraft.deliveryFeeCents,
  };
}

export function currentDraftValues(application: ApplicationRow | undefined): Record<string, unknown> {
  if (!application) return { ...emptyApplicationDraft, openingDays: [] };
  return { ...emptyApplicationDraft, ...storedDraft(application), ...(application.draftData ? record(application.draftData) : {}) };
}

export function applicationDatabaseValues(input: VendorApplicationInput) {
  return {
    storeName: input.storeName.trim(), description: input.description.trim(), businessType: input.businessType.trim(),
    area: input.area.trim(), opensAt: input.opensAt, closesAt: input.closesAt, prepMinutes: input.prepMinutes,
    offersDelivery: input.offersDelivery, offersCollection: input.offersCollection,
    deliveryFeeCents: input.offersDelivery ? input.deliveryFeeCents : 0,
    ownerName: input.ownerName?.trim() || null, contactEmail: input.contactEmail?.trim() || null,
    whatsappNumber: input.whatsappNumber?.trim() || null, physicalAddress: input.physicalAddress?.trim() || null,
    serviceArea: input.serviceArea?.trim() || null, openingDays: input.openingDays?.length ? [...input.openingDays] : null,
    deliveryRadiusKm: input.deliveryRadiusKm ?? null,
  };
}

export function normalizeVendorApplicationSubmission(input: VendorApplicationInput): VendorApplicationInput | string {
  const normalized = normalizeVendorApplication(input);
  if (typeof normalized === "string") return normalized;
  const candidate: VendorApplicationInput = {
    ...normalized,
    ownerName: input.ownerName?.trim() || null, contactEmail: input.contactEmail?.trim() || null,
    whatsappNumber: input.whatsappNumber?.trim() || null, physicalAddress: input.physicalAddress?.trim() || null,
    serviceArea: input.serviceArea?.trim() || null, openingDays: input.openingDays ? [...input.openingDays] : null,
    deliveryRadiusKm: input.deliveryRadiusKm ?? null, termsAccepted: input.termsAccepted === true,
  };
  if (!candidate.ownerName || candidate.ownerName.length < 2) return "Enter the owner or manager name";
  if (!candidate.contactEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate.contactEmail)) return "Enter a valid contact email";
  if (!candidate.whatsappNumber || !/^\+[1-9]\d{7,14}$/.test(candidate.whatsappNumber)) {
    return "Enter WhatsApp number in international format, for example +27821234567";
  }
  if (!candidate.physicalAddress || candidate.physicalAddress.length < 5) return "Enter a physical business address";
  if (!candidate.openingDays?.length) return "Choose at least one opening day";
  if (candidate.offersDelivery && (!candidate.deliveryRadiusKm || candidate.deliveryRadiusKm < 1 || candidate.deliveryRadiusKm > 500)) {
    return "Enter a delivery radius between 1 and 500 km";
  }
  if (candidate.termsAccepted !== true) return "Accept the vendor terms before submitting";
  return candidate;
}

export function payoutForResponse(payout: PayoutRow): VendorPayoutAccount {
  return {
    id: payout.id, storeId: payout.storeId, provider: payout.provider,
    hasSubaccount: payout.providerReference.startsWith("ACCT_"),
    status: payout.status, accountHolderName: payout.accountHolderName,
    accountHolderVerifiedAt: payout.accountHolderVerifiedAt, reviewMessage: payout.reviewMessage,
    createdAt: payout.createdAt, updatedAt: payout.updatedAt,
  };
}

function present(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export function buildOnboardingChecklist(
  store: StoreRow, application: ApplicationRow | undefined,
  products: Array<{ isPublished: boolean; isAvailable: boolean }>, payout: PayoutRow | undefined,
  directTransferAccount?: { status: string } | null, directTransferEnabled = false,
): VendorOnboardingChecklist {
  const legacyActive = store.setupStatus === "active";
  const contactComplete = present(store.ownerName) && present(store.contactEmail) && present(store.whatsappNumber)
    && present(store.physicalAddress) && Boolean(store.openingDays?.length)
    && (!store.offersDelivery || Boolean(store.deliveryRadiusKm));
  const profileComplete = present(store.name) && present(store.description) && present(store.businessType)
    && present(store.area) && present(store.opensAt) && present(store.closesAt) && (legacyActive || contactComplete);
  const menuComplete = products.some((product) => product.isPublished && product.isAvailable);
  const payoutVerified = (payout?.status === "verified"
    && payout.providerReference.startsWith("ACCT_")
    && vendorPayoutOperationsEnabled())
    || (directTransferEnabled && directTransferAccount?.status === "approved");
  const termsAccepted = legacyActive || Boolean(application?.termsAcceptedAt);
  const missing: string[] = [];
  if (!profileComplete) missing.push("Complete the business, contact, location, and operations details");
  if (!menuComplete) missing.push("Publish at least one available dish");
  if (!payoutVerified) missing.push("Set up an approved payout or direct-transfer account");
  if (!termsAccepted) missing.push("Accept the vendor terms");
  return { profileComplete, menuComplete, payoutVerified, termsAccepted, missing };
}
