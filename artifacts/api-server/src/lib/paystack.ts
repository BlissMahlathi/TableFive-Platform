import { logger } from "./logger";

const PAYSTACK_BASE_URL = "https://api.paystack.co";

export type PaystackBank = {
  id: number;
  name: string;
  code: string;
  slug: string;
  currency: string;
  type: string;
  country: string;
  active: boolean;
  supportedTypes: string[];
};

export type PaystackAccountValidation = {
  verified: boolean;
  verificationMessage: string;
  accountHolderMatch: boolean;
  accountOpen: boolean;
  accountAcceptsCredits: boolean;
  accountAcceptsDebits: boolean;
  accountOpenForMoreThanThreeMonths: boolean;
};

export type PaystackSubaccount = {
  subaccountCode: string;
  businessName: string;
  accountName: string | null;
  settlementBank: string | null;
  isVerified: boolean;
};

export type PaystackAccountType = "personal" | "business";

export type VendorSplitShare = {
  storeId: number;
  subaccountCode: string;
  vendorShareCents: number;
  platformCommissionCents: number;
  deliveryFeeCents: number;
};

export type PolicyDrivenOrderSplit = {
  storeId: number;
  vendorSubaccountCode: string;
  foodSubtotalCents: number;
  commissionRateBps: number;
  commissionCents: number;
  fulfilmentMethod: "collection" | "delivery";
  deliveryFeeCents: number;
  deliveryAllocation?: {
    responsibleParty: "vendor" | "delivery_partner" | "platform";
    deliveryPartnerSubaccountCode?: string | null;
    deliveryFeeCents: number;
    coordinationFeeCents: number;
    recipientAmountCents: number;
  } | null;
};

export type PolicyDrivenOrderShare = {
  storeId: number;
  vendorShareCents: number;
  commissionCents: number;
  deliveryRecipientAmountCents: number;
  deliveryResponsibleParty: "vendor" | "delivery_partner" | "platform" | null;
  deliveryPartnerShareCents: number;
  coordinationFeeCents: number;
};

export type DynamicSplitPayload = {
  type: "flat";
  bearer_type: "account";
  name: string;
  reference: string;
  subaccounts: Array<{ subaccount: string; share: number }>;
};

export class PaystackError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

function secretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new PaystackError("Paystack is not configured", 503);
  return key;
}

async function paystackRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${PAYSTACK_BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${secretKey()}`,
        "Content-Type": "application/json",
        ...init?.headers,
      },
    });
  } catch {
    throw new PaystackError("Paystack could not be reached", 503);
  }

  const payload = await response.json().catch(() => null) as {
    status?: boolean;
    message?: string;
    data?: unknown;
  } | null;

  if (!response.ok || !payload?.status) {
    logger.warn({ path, status: response.status }, "Paystack request failed");
    throw new PaystackError("Paystack could not complete this request", response.status === 400 ? 400 : 502);
  }
  return payload.data as T;
}

function parseBank(row: unknown): PaystackBank | null {
  if (!row || typeof row !== "object") return null;
  const bank = row as Record<string, unknown>;
  if (typeof bank.code !== "string" || typeof bank.name !== "string") return null;
  return {
    id: typeof bank.id === "number" ? bank.id : 0,
    name: bank.name,
    code: bank.code,
    slug: typeof bank.slug === "string" ? bank.slug : "",
    currency: typeof bank.currency === "string" ? bank.currency : "ZAR",
    type: typeof bank.type === "string" ? bank.type : "basa",
    country: typeof bank.country === "string" ? bank.country : "South Africa",
    active: bank.active !== false,
    supportedTypes: Array.isArray(bank.supported_types)
      ? bank.supported_types.filter((item): item is string => typeof item === "string")
      : [],
  };
}

/**
 * Lists South African banks that support account verification, using
 * Paystack's enabled_for_verification filter. Falls back to the full ZAR
 * bank list so a bank that cannot be verified can still be selected.
 */
export async function listSouthAfricanBanks(): Promise<PaystackBank[]> {
  const [verifiable, all] = await Promise.all([
    paystackRequest<unknown[]>("/bank?currency=ZAR&enabled_for_verification=true"),
    paystackRequest<unknown[]>("/bank?country=south%20africa&currency=ZAR&perPage=100"),
  ]);
  const supported = new Map<string, PaystackBank>();
  for (const row of verifiable) {
    const bank = parseBank(row);
    if (bank) supported.set(bank.code, bank);
  }
  for (const row of all) {
    const bank = parseBank(row);
    if (bank && !supported.has(bank.code)) supported.set(bank.code, bank);
  }
  return [...supported.values()]
    .filter((bank) => bank.currency === "ZAR")
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type BankAccountInput = {
  bankCode: string;
  accountNumber: string;
  accountHolderName: string;
  accountType: PaystackAccountType;
  documentType?: "identityNumber" | "passportNumber" | "businessRegistrationNumber";
  documentNumber?: string;
};

/** Validates a South African account with Paystack before subaccount creation. */
export async function validateSouthAfricanAccount(
  input: BankAccountInput,
): Promise<PaystackAccountValidation> {
  const documentType = input.documentType
    ?? (input.accountType === "business" ? "businessRegistrationNumber" : "identityNumber");
  const data = await paystackRequest<Record<string, unknown>>("/bank/validate", {
    method: "POST",
    body: JSON.stringify({
      bank_code: input.bankCode,
      country_code: "ZA",
      account_number: input.accountNumber,
      account_name: input.accountHolderName,
      account_type: input.accountType,
      document_type: documentType,
      ...(input.documentNumber ? { document_number: input.documentNumber } : {}),
    }),
  });
  return {
    verified: data.verified === true,
    verificationMessage: typeof data.verificationMessage === "string" ? data.verificationMessage : "Account verification completed",
    accountHolderMatch: data.accountHolderMatch === true,
    accountOpen: data.accountOpen === true,
    accountAcceptsCredits: data.accountAcceptsCredits === true,
    accountAcceptsDebits: data.accountAcceptsDebits === true,
    accountOpenForMoreThanThreeMonths: data.accountOpenForMoreThanThreeMonths === true,
  };
}

/**
 * Creates a Paystack subaccount for a vendor. `percentageCharge` is the
 * platform's share and matches the vendor's commission rate.
 */
export async function createVendorSubaccount(input: {
  businessName: string;
  bankCode: string;
  accountNumber: string;
  percentageCharge: number;
  contactEmail?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  description?: string;
}): Promise<PaystackSubaccount> {
  const data = await paystackRequest<Record<string, unknown>>("/subaccount", {
    method: "POST",
    body: JSON.stringify({
      business_name: input.businessName,
      settlement_bank: input.bankCode,
      account_number: input.accountNumber,
      percentage_charge: input.percentageCharge,
      description: input.description ?? "TableFive marketplace vendor",
      primary_contact_email: input.contactEmail ?? undefined,
      primary_contact_name: input.contactName ?? undefined,
      primary_contact_phone: input.contactPhone ?? undefined,
    }),
  });
  if (typeof data.subaccount_code !== "string" || !data.subaccount_code.startsWith("ACCT_")) {
    throw new PaystackError("Paystack did not return a subaccount code", 502);
  }
  return {
    subaccountCode: data.subaccount_code,
    businessName: typeof data.business_name === "string" ? data.business_name : input.businessName,
    accountName: typeof data.account_name === "string" ? data.account_name : null,
    settlementBank: typeof data.settlement_bank === "string" ? data.settlement_bank : null,
    isVerified: data.is_verified === true,
  };
}

/**
 * Calculates each vendor's share from their own food subtotal minus
 * TableFive's commission, then builds Paystack's dynamic flat split payload.
 *
 * Example: R100 + R150 food at 10% commission -> TableFive R25, vendor A R90,
 * vendor B R135. `share` values are integer ZAR cents because ZAR uses cents
 * as its smallest unit.
 */
export function calculateDynamicSplit(input: {
  reference: string;
  name: string;
  deliveryFeeAllocation: "platform" | "vendors";
  vendors: Array<{
    storeId: number;
    subaccountCode: string;
    foodSubtotalCents: number;
    commissionRate: number;
    deliveryFeeCents: number;
  }>;
}): {
  split: DynamicSplitPayload;
  shares: VendorSplitShare[];
  platformCommissionCents: number;
  platformDeliveryFeesCents: number;
} {
  let platformCommissionCents = 0;
  let platformDeliveryFeesCents = 0;
  const shares: VendorSplitShare[] = [];

  for (const vendor of input.vendors) {
    if (!Number.isInteger(vendor.foodSubtotalCents) || vendor.foodSubtotalCents < 0) {
      throw new Error("Vendor subtotal must be a non-negative integer in cents");
    }
    if (!Number.isFinite(vendor.commissionRate) || vendor.commissionRate < 0 || vendor.commissionRate > 100) {
      throw new Error("Vendor commission rate must be between 0 and 100");
    }
    if (!Number.isInteger(vendor.deliveryFeeCents) || vendor.deliveryFeeCents < 0) {
      throw new Error("Vendor delivery fee must be a non-negative integer in cents");
    }
    if (!vendor.subaccountCode.startsWith("ACCT_")) {
      throw new Error("Vendor has no valid Paystack subaccount");
    }
    // Round half-up to whole cents so every rand is accounted for.
    const commission = Math.round(vendor.foodSubtotalCents * (vendor.commissionRate / 100));
    const vendorDeliveryFee = input.deliveryFeeAllocation === "vendors" ? vendor.deliveryFeeCents : 0;
    if (input.deliveryFeeAllocation === "platform") platformDeliveryFeesCents += vendor.deliveryFeeCents;
    const vendorShare = vendor.foodSubtotalCents - commission + vendorDeliveryFee;
    platformCommissionCents += commission;
    shares.push({
      storeId: vendor.storeId,
      subaccountCode: vendor.subaccountCode,
      vendorShareCents: vendorShare,
      platformCommissionCents: commission,
      deliveryFeeCents: vendorDeliveryFee,
    });
  }

  const split: DynamicSplitPayload = {
    type: "flat",
    bearer_type: "account",
    name: input.name.slice(0, 120),
    reference: input.reference,
    subaccounts: shares.map((share) => ({
      subaccount: share.subaccountCode,
      share: share.vendorShareCents,
    })),
  };

  return { split, shares, platformCommissionCents, platformDeliveryFeesCents };
}

/** Builds a checkout split from immutable policy and per-order delivery snapshots. */
export function calculatePolicyDrivenSplit(input: {
  reference: string;
  name: string;
  checkoutTotalCents: number;
  orders: PolicyDrivenOrderSplit[];
}): {
  split: DynamicSplitPayload;
  orderShares: PolicyDrivenOrderShare[];
  platformCommissionCents: number;
  platformDeliveryFeesCents: number;
  platformCoordinationFeesCents: number;
  serviceFeeCents: 0;
} {
  if (!Number.isInteger(input.checkoutTotalCents) || input.checkoutTotalCents < 1) {
    throw new Error("Checkout total must be a positive integer in cents");
  }
  if (!input.orders.length) throw new Error("Checkout must contain vendor orders");

  const recipientShares = new Map<string, number>();
  const orderShares: PolicyDrivenOrderShare[] = [];
  const seenStores = new Set<number>();
  let platformCommissionCents = 0;
  let platformDeliveryFeesCents = 0;
  let platformCoordinationFeesCents = 0;

  const addRecipientShare = (code: string, cents: number) => {
    if (!code.startsWith("ACCT_")) throw new Error("Every split recipient needs a supported subaccount");
    if (cents < 0 || !Number.isInteger(cents)) throw new Error("Split amounts must be non-negative integer cents");
    if (cents > 0) recipientShares.set(code, (recipientShares.get(code) ?? 0) + cents);
  };

  for (const order of input.orders) {
    if (!Number.isInteger(order.storeId) || order.storeId < 1 || seenStores.has(order.storeId)) {
      throw new Error("Each checkout must contain one order per store");
    }
    seenStores.add(order.storeId);
    if (!Number.isInteger(order.foodSubtotalCents) || order.foodSubtotalCents < 0) {
      throw new Error("Food subtotal must be a non-negative integer in cents");
    }
    if (!Number.isInteger(order.commissionRateBps) || order.commissionRateBps < 0 || order.commissionRateBps > 10000) {
      throw new Error("Commission rate must be an approved value between 0 and 10000 basis points");
    }
    if (!Number.isInteger(order.deliveryFeeCents) || order.deliveryFeeCents < 0) {
      throw new Error("Delivery fee must be a non-negative integer in cents");
    }
    if (!Number.isInteger(order.commissionCents) || order.commissionCents < 0
      || order.commissionCents > order.foodSubtotalCents) {
      throw new Error("Commission amount must be bounded by the food subtotal");
    }
    const calculatedCommission = Math.round(order.foodSubtotalCents * order.commissionRateBps / 10000);
    if (calculatedCommission !== order.commissionCents) {
      throw new Error("Stored commission does not match the approved rate");
    }
    if (!order.vendorSubaccountCode.startsWith("ACCT_")) {
      throw new Error("Vendor has no verified Paystack subaccount");
    }

    let responsibleParty: PolicyDrivenOrderShare["deliveryResponsibleParty"] = null;
    let deliveryRecipientAmountCents = 0;
    let deliveryPartnerShareCents = 0;
    let coordinationFeeCents = 0;
    if (order.fulfilmentMethod === "collection") {
      if (order.deliveryFeeCents !== 0 || order.deliveryAllocation) {
        throw new Error("Collection orders cannot include delivery fees or delivery allocations");
      }
    } else {
      const allocation = order.deliveryAllocation;
      if (!allocation || allocation.deliveryFeeCents !== order.deliveryFeeCents) {
        throw new Error("Delivery order has no matching responsibility and fee allocation");
      }
      if (!Number.isInteger(allocation.coordinationFeeCents)
        || allocation.coordinationFeeCents < 0
        || allocation.coordinationFeeCents > allocation.deliveryFeeCents
        || allocation.recipientAmountCents !== allocation.deliveryFeeCents - allocation.coordinationFeeCents) {
        throw new Error("Delivery fee allocation does not reconcile");
      }
      responsibleParty = allocation.responsibleParty;
      coordinationFeeCents = allocation.coordinationFeeCents;
      if (allocation.responsibleParty === "vendor") {
        if (allocation.coordinationFeeCents !== 0) throw new Error("Vendor delivery cannot include a platform coordination fee");
        deliveryRecipientAmountCents = allocation.recipientAmountCents;
      } else if (allocation.responsibleParty === "platform") {
        if (allocation.coordinationFeeCents !== 0) throw new Error("Platform delivery cannot include a partner coordination fee");
        platformDeliveryFeesCents += allocation.recipientAmountCents;
      } else {
        const partnerCode = allocation.deliveryPartnerSubaccountCode;
        if (!partnerCode || !partnerCode.startsWith("ACCT_")) {
          throw new Error("Delivery partner settlement destination is missing or unsupported");
        }
        deliveryPartnerShareCents = allocation.recipientAmountCents;
        platformCoordinationFeesCents += allocation.coordinationFeeCents;
        addRecipientShare(partnerCode, deliveryPartnerShareCents);
      }
    }

    platformCommissionCents += order.commissionCents;
    const vendorShareCents = order.foodSubtotalCents - order.commissionCents + deliveryRecipientAmountCents;
    addRecipientShare(order.vendorSubaccountCode, vendorShareCents);
    orderShares.push({
      storeId: order.storeId,
      vendorShareCents,
      commissionCents: order.commissionCents,
      deliveryRecipientAmountCents,
      deliveryResponsibleParty: responsibleParty,
      deliveryPartnerShareCents,
      coordinationFeeCents,
    });
  }

  const platformShareCents = platformCommissionCents
    + platformDeliveryFeesCents
    + platformCoordinationFeesCents;
  const splitTotal = [...recipientShares.values()].reduce((sum, amount) => sum + amount, 0)
    + platformShareCents;
  if (splitTotal !== input.checkoutTotalCents) {
    throw new Error("Vendor, platform and delivery partner shares do not match the checkout total");
  }
  const subaccounts = [...recipientShares.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([subaccount, share]) => ({ subaccount, share }));
  if (!subaccounts.length) throw new Error("At least one provider subaccount must receive a positive share");

  return {
    split: {
      type: "flat",
      bearer_type: "account",
      name: input.name.slice(0, 120),
      reference: input.reference,
      subaccounts,
    },
    orderShares,
    platformCommissionCents,
    platformDeliveryFeesCents,
    platformCoordinationFeesCents,
    serviceFeeCents: 0,
  };
}
