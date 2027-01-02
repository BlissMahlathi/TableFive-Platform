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

/** Provider money movement stays off until the unconfirmed provider path is approved. */
export function vendorPayoutOperationsEnabled(): boolean {
  // No written Paystack confirmation or complete provider refund-reconciliation
  // path is recorded yet. Environment values cannot authorize financial flows.
  const southAfricanSettlementApproved = false;
  const providerRefundReconciliationReady = false;
  return southAfricanSettlementApproved && providerRefundReconciliationReady;
}

/** Active stores may be browsed and have items placed in a cart while payment is set up. */
export function storeCanAcceptMarketplaceOrders(store: {
  status: string;
  setupStatus: string;
}): boolean {
  return store.status === "approved" && store.setupStatus === "active";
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
  return storeCanAcceptMarketplaceOrders(store)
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
