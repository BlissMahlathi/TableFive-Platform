export type ManualTransferAccountInput = {
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  accountType: "personal" | "business";
  branchCode: string | null;
};

export type ManualTransferStatus = "pending" | "confirmed" | "cancelled";

export function directTransferFeatureEnabled(
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return environment.TABLEFIVE_DIRECT_TRANSFER_ENABLED === "true";
}

export function directTransferVendorDeliveryEnabled(
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return directTransferFeatureEnabled(environment)
    && environment.TABLEFIVE_DIRECT_TRANSFER_VENDOR_DELIVERY_ENABLED === "true";
}

export function normalizeManualTransferAccount(raw: unknown): ManualTransferAccountInput | string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return "Enter the bank transfer details";
  }
  const body = raw as Record<string, unknown>;
  const bankName = typeof body.bankName === "string" ? body.bankName.trim() : "";
  const accountHolderName = typeof body.accountHolderName === "string"
    ? body.accountHolderName.trim()
    : "";
  const accountNumber = typeof body.accountNumber === "string"
    ? body.accountNumber.replace(/\s+/g, "")
    : "";
  const accountType = body.accountType;
  const branchRaw = body.branchCode;
  const branchCode = typeof branchRaw === "string" ? branchRaw.trim() : "";

  if (bankName.length < 2 || bankName.length > 100) return "Enter the bank name";
  if (accountHolderName.length < 2 || accountHolderName.length > 120) {
    return "Enter the account holder name";
  }
  if (!/^\d{6,20}$/.test(accountNumber)) return "Enter a valid bank account number";
  if (accountType !== "personal" && accountType !== "business") {
    return "Choose a personal or business account";
  }
  if (branchCode && !/^\d{1,8}$/.test(branchCode)) return "Enter a valid branch code";

  return {
    bankName,
    accountHolderName,
    accountNumber,
    accountType,
    branchCode: branchCode || null,
  };
}

export function canAcceptManualTransfer(input: {
  featureEnabled: boolean;
  store: { status: string; setupStatus: string };
  account?: { status: string } | null;
}): boolean {
  return input.featureEnabled
    && input.store.status === "approved"
    && input.store.setupStatus === "active"
    && input.account?.status === "approved";
}

export function manualTransferAmount(input: {
  subtotalCents: number;
  deliveryFeeCents: number;
  fulfilmentMethod: "collection" | "delivery";
  deliveryResponsibleParty: "vendor" | "delivery_partner" | "platform" | null;
}): number | null {
  if (!Number.isSafeInteger(input.subtotalCents) || input.subtotalCents < 1
    || !Number.isSafeInteger(input.deliveryFeeCents) || input.deliveryFeeCents < 0) {
    return null;
  }
  if (input.fulfilmentMethod === "collection") {
    return input.deliveryFeeCents === 0 ? input.subtotalCents : null;
  }
  if (input.deliveryResponsibleParty !== "vendor") return null;
  return input.subtotalCents + input.deliveryFeeCents;
}

export function manualTransferCheckoutState(statuses: readonly ManualTransferStatus[]): {
  checkoutStatus: "pending" | "paid" | "cancelled";
  paymentStatus: "pending" | "succeeded" | "failed";
} {
  if (statuses.length > 0 && statuses.every((status) => status === "confirmed")) {
    return { checkoutStatus: "paid", paymentStatus: "succeeded" };
  }
  if (statuses.length > 0 && statuses.every((status) => status === "cancelled")) {
    return { checkoutStatus: "cancelled", paymentStatus: "failed" };
  }
  return { checkoutStatus: "pending", paymentStatus: "pending" };
}

export function isSameManualTransferAccount(
  current: ManualTransferAccountInput,
  next: ManualTransferAccountInput,
): boolean {
  return current.bankName === next.bankName
    && current.accountHolderName === next.accountHolderName
    && current.accountNumber === next.accountNumber
    && current.accountType === next.accountType
    && current.branchCode === next.branchCode;
}
