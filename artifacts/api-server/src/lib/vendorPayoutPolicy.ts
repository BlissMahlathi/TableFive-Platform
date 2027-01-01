import type { PaystackAccountType } from "./paystack";

export type BankAccountSubmission = {
  bankCode: string;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  accountType: PaystackAccountType;
  documentType?: "identityNumber" | "passportNumber" | "businessRegistrationNumber";
  documentNumber?: string;
};

export function configuredVendorCommissionRate(): number | null {
  const raw = process.env.TABLEFIVE_VENDOR_COMMISSION_PERCENT;
  if (!raw?.trim()) return null;
  const rate = Number(raw);
  return Number.isFinite(rate) && rate >= 0 && rate <= 100 ? rate : null;
}

/** Provider money movement stays off until each operational decision is explicit. */
export function vendorPayoutOperationsEnabled(): boolean {
  // There is not yet a database-backed admin policy, per-order delivery
  // responsibility, or cause-based refund ledger. Environment flags alone
  // must not enable real vendor payouts.
  const financialPolicyModelImplemented = false;
  return financialPolicyModelImplemented
    && process.env.TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED === "true"
    && process.env.TABLEFIVE_PAYSTACK_SETTLEMENT_CONFIRMED === "true"
    && process.env.TABLEFIVE_SPLIT_SETTLEMENT_ENABLED === "true"
    && ["platform", "vendors", "manual"].includes(process.env.TABLEFIVE_REFUND_ALLOCATION ?? "")
    && (process.env.TABLEFIVE_DELIVERY_FEE_ALLOCATION === "platform"
      || process.env.TABLEFIVE_DELIVERY_FEE_ALLOCATION === "vendors")
    && configuredVendorCommissionRate() !== null;
}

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

/** A vendor may trade only after approval, activation, and verified payout setup. */
export function vendorCanSell(store: {
  status: string;
  setupStatus: string;
}, payout?: { status: string; providerReference: string } | null): boolean {
  return store.status === "approved"
    && store.setupStatus === "active"
    && vendorPayoutOperationsEnabled()
    && payout?.status === "verified"
    && payout.providerReference.startsWith("ACCT_");
}

/** Only the owner of an approved store may reach payout setup. */
export function canAccessPayoutSetup(store: { status: string }): boolean {
  return store.status === "approved";
}

/** A payout setup can only begin before a request has been recorded. */
export function canSubmitBankDetails(store: {
  status: string;
}, payout?: { status: string } | null): boolean {
  return canAccessPayoutSetup(store)
    && (!payout || payout.status === "not_started");
}
