import type { PaystackAccountType } from "./paystack";

export type VendorOnboardingStatus =
  | "pending"
  | "approved"
  | "payout_setup"
  | "verification_pending"
  | "active";

export const ONBOARDING_SEQUENCE: VendorOnboardingStatus[] = [
  "pending",
  "approved",
  "payout_setup",
  "verification_pending",
  "active",
];

const FORWARD_TRANSITIONS: Record<VendorOnboardingStatus, VendorOnboardingStatus[]> = {
  pending: ["approved"],
  approved: ["payout_setup"],
  payout_setup: ["verification_pending"],
  verification_pending: ["active", "payout_setup"],
  active: ["payout_setup", "verification_pending"],
};

/**
 * Forward progress through the required sequence plus deliberate resets when
 * bank details change or verification fails.
 */
export function canTransitionOnboarding(
  from: VendorOnboardingStatus,
  to: VendorOnboardingStatus,
): boolean {
  return from === to || (FORWARD_TRANSITIONS[from]?.includes(to) ?? false);
}

export type BankAccountSubmission = {
  bankCode: string;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  accountType: PaystackAccountType;
  documentType?: "identityNumber" | "passportNumber" | "businessRegistrationNumber";
  documentNumber?: string;
};

export function normalizeBankAccountSubmission(raw: unknown): BankAccountSubmission | string {
  if (!raw || typeof raw !== "object") return "Enter your banking details";
  const body = raw as Record<string, unknown>;
  const bankCode = typeof body.bankCode === "string" ? body.bankCode.trim() : "";
  const bankName = typeof body.bankName === "string" ? body.bankName.trim().slice(0, 120) : "";
  const accountHolderName = typeof body.accountHolderName === "string" ? body.accountHolderName.trim() : "";
  const accountNumber = typeof body.accountNumber === "string" ? body.accountNumber.replace(/\s+/g, "") : "";
  const accountType = body.accountType;
  const documentType = body.documentType;
  const documentNumber = typeof body.documentNumber === "string" ? body.documentNumber.trim() : "";

  if (!/^[0-9A-Za-z]{3,12}$/.test(bankCode)) return "Choose a bank from the list";
  if (accountHolderName.length < 2 || accountHolderName.length > 120) {
    return "Enter the account holder name as it appears at the bank";
  }
  if (!/^\d{6,20}$/.test(accountNumber)) {
    return "Enter a valid South African account number (6 to 20 digits)";
  }
  if (accountType !== "personal" && accountType !== "business") {
    return "Choose a personal or business account type";
  }
  if (documentType !== undefined && documentType !== "identityNumber"
    && documentType !== "passportNumber" && documentType !== "businessRegistrationNumber") {
    return "Choose a valid identity document type";
  }
  if (documentNumber && !/^[A-Za-z0-9/-]{4,30}$/.test(documentNumber)) {
    return "Enter a valid identity or business registration number";
  }

  return {
    bankCode,
    bankName: bankName || bankCode,
    accountHolderName,
    accountNumber,
    accountType,
    documentType,
    documentNumber: documentNumber || undefined,
  };
}

/**
 * A vendor may only trade when the store is approved, activated, and its
 * payout account is verified. Sample/legacy active stores are marked verified
 * by the migration.
 */
export function vendorCanSell(store: {
  status: string;
  setupStatus: string;
  payoutVerified: boolean;
  onboardingStatus: string;
}): boolean {
  return store.status === "approved"
    && store.setupStatus === "active"
    && store.payoutVerified
    && store.onboardingStatus === "active";
}

/** Only the owner of an approved store may reach payout setup. */
export function canAccessPayoutSetup(store: {
  status: string;
  onboardingStatus: string;
}): boolean {
  return store.status === "approved"
    && store.onboardingStatus !== "pending";
}

/** Bank details may be submitted/resubmitted once an admin approved the vendor. */
export function canSubmitBankDetails(store: {
  status: string;
  onboardingStatus: string;
}): boolean {
  return canAccessPayoutSetup(store)
    && ["approved", "payout_setup", "verification_pending", "active"].includes(store.onboardingStatus);
}
