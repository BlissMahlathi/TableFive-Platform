import assert from "node:assert/strict";
import test from "node:test";
import type { VendorApplicationInput } from "@workspace/api-zod";
import {
  applicationForResponse, buildOnboardingChecklist, normalizeVendorApplicationSubmission,
  type ApplicationRow, type PayoutRow, type StoreRow,
} from "./vendorOnboardingPolicy";

const valid: VendorApplicationInput = {
  storeName: "  Bliss Kitchen  ",
  description: "Fresh South African food made in our home kitchen.",
  businessType: "Home kitchen",
  area: "Braamfontein",
  opensAt: "09:00",
  closesAt: "17:00",
  prepMinutes: 25,
  offersDelivery: true,
  offersCollection: true,
  deliveryFeeCents: 2500,
  ownerName: "  Bliss  ",
  contactEmail: "bliss@example.com",
  whatsappNumber: "+27821234567",
  physicalAddress: "12 Example Street, Johannesburg",
  serviceArea: "Braamfontein and surrounds",
  openingDays: ["Monday", "Friday"],
  deliveryRadiusKm: 10,
  termsAccepted: true,
};

test("validates and normalizes the complete vendor submission", () => {
  const result = normalizeVendorApplicationSubmission(valid);
  assert.notEqual(typeof result, "string");
  if (typeof result === "string") return;
  assert.equal(result.storeName, "Bliss Kitchen");
  assert.equal(result.ownerName, "Bliss");
  assert.equal(result.termsAccepted, true);
});

test("requires terms, contact details, opening days, and delivery radius at submission", () => {
  assert.equal(normalizeVendorApplicationSubmission({ ...valid, termsAccepted: false }), "Accept the vendor terms before submitting");
  assert.equal(normalizeVendorApplicationSubmission({ ...valid, whatsappNumber: "082" }), "Enter WhatsApp number in international format, for example +27821234567");
  assert.equal(normalizeVendorApplicationSubmission({ ...valid, openingDays: [] }), "Choose at least one opening day");
  assert.equal(normalizeVendorApplicationSubmission({ ...valid, deliveryRadiusKm: null }), "Enter a delivery radius between 1 and 500 km");
});

test("merges partial drafts without exposing the raw draft JSON", () => {
  const row = {
    id: 1,
    storeName: "",
    description: "",
    businessType: "",
    area: "",
    opensAt: "09:00",
    closesAt: "17:00",
    prepMinutes: 20,
    offersDelivery: false,
    offersCollection: true,
    deliveryFeeCents: 0,
    ownerName: null,
    contactEmail: null,
    whatsappNumber: null,
    physicalAddress: null,
    serviceArea: null,
    openingDays: null,
    deliveryRadiusKm: null,
    termsAcceptedAt: null,
    draftData: { storeName: "Bliss Kitchen", ownerName: "Bliss", step: 2 },
  } as unknown as ApplicationRow;
  const result = applicationForResponse(row);
  assert.equal(result.storeName, "Bliss Kitchen");
  assert.equal(result.ownerName, "Bliss");
  assert.equal((result as typeof result & { step?: number }).step, 2);
  assert.equal("draftData" in result, false);
});

test("does not report payout readiness before the finance policy model exists", () => {
  const gateKeys = [
    "TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED",
    "TABLEFIVE_PAYSTACK_SETTLEMENT_CONFIRMED",
    "TABLEFIVE_SPLIT_SETTLEMENT_ENABLED",
    "TABLEFIVE_REFUND_ALLOCATION",
    "TABLEFIVE_DELIVERY_FEE_ALLOCATION",
    "TABLEFIVE_VENDOR_COMMISSION_PERCENT",
  ];
  const previous = Object.fromEntries(gateKeys.map((key) => [key, process.env[key]]));
  process.env.TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED = "true";
  process.env.TABLEFIVE_PAYSTACK_SETTLEMENT_CONFIRMED = "true";
  process.env.TABLEFIVE_SPLIT_SETTLEMENT_ENABLED = "true";
  process.env.TABLEFIVE_REFUND_ALLOCATION = "manual";
  process.env.TABLEFIVE_DELIVERY_FEE_ALLOCATION = "platform";
  process.env.TABLEFIVE_VENDOR_COMMISSION_PERCENT = "10";
  try {
  const store = {
    id: 1,
    ownerUserId: "user-id",
    name: "Bliss Kitchen",
    description: valid.description,
    businessType: valid.businessType,
    area: valid.area,
    opensAt: valid.opensAt,
    closesAt: valid.closesAt,
    offersDelivery: true,
    offersCollection: true,
    deliveryRadiusKm: 10,
    setupStatus: "in_progress",
    ownerName: "Bliss",
    contactEmail: valid.contactEmail,
    whatsappNumber: valid.whatsappNumber,
    physicalAddress: valid.physicalAddress,
    openingDays: ["Monday"],
  } as StoreRow;
  const application = { termsAcceptedAt: new Date() } as ApplicationRow;
  const payout = { status: "verified", providerReference: "ACCT_test" } as PayoutRow;
  const complete = buildOnboardingChecklist(store, application, [{ isPublished: true, isAvailable: true }], payout);
  assert.deepEqual(complete.missing, ["Set up an approved payout or direct-transfer account"]);
  const incomplete = buildOnboardingChecklist(store, application, [], undefined);
  assert.deepEqual(incomplete.missing, ["Publish at least one available dish", "Set up an approved payout or direct-transfer account"]);
  const directTransferReady = buildOnboardingChecklist(
    store,
    application,
    [{ isPublished: true, isAvailable: true }],
    undefined,
    { status: "approved" },
    true,
  );
  assert.deepEqual(directTransferReady.missing, []);
  const directTransferDisabled = buildOnboardingChecklist(
    store,
    application,
    [{ isPublished: true, isAvailable: true }],
    undefined,
    { status: "approved" },
    false,
  );
  assert.deepEqual(directTransferDisabled.missing, ["Set up an approved payout or direct-transfer account"]);
  } finally {
    for (const key of gateKeys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
