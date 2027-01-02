import assert from "node:assert/strict";
import test from "node:test";
import {
  canAcceptManualTransfer,
  directTransferFeatureEnabled,
  directTransferVendorDeliveryEnabled,
  isSameManualTransferAccount,
  manualTransferAmount,
  manualTransferCheckoutState,
  normalizeManualTransferAccount,
} from "./manualTransferPolicy";

test("direct transfer requires the explicit feature gate, active store, and approved account", () => {
  const store = { status: "approved", setupStatus: "active" };
  const account = { status: "approved" };
  assert.equal(directTransferFeatureEnabled({ TABLEFIVE_DIRECT_TRANSFER_ENABLED: "true" }), true);
  assert.equal(directTransferFeatureEnabled({ TABLEFIVE_DIRECT_TRANSFER_ENABLED: "false" }), false);
  assert.equal(directTransferVendorDeliveryEnabled({
    TABLEFIVE_DIRECT_TRANSFER_ENABLED: "true",
    TABLEFIVE_DIRECT_TRANSFER_VENDOR_DELIVERY_ENABLED: "true",
  }), true);
  assert.equal(directTransferVendorDeliveryEnabled({
    TABLEFIVE_DIRECT_TRANSFER_ENABLED: "true",
    TABLEFIVE_DIRECT_TRANSFER_VENDOR_DELIVERY_ENABLED: "false",
  }), false);
  assert.equal(canAcceptManualTransfer({ featureEnabled: false, store, account }), false);
  assert.equal(canAcceptManualTransfer({ featureEnabled: true, store: { ...store, setupStatus: "in_progress" }, account }), false);
  assert.equal(canAcceptManualTransfer({ featureEnabled: true, store, account: { status: "pending_review" } }), false);
  assert.equal(canAcceptManualTransfer({ featureEnabled: true, store, account }), true);
});

test("bank details are normalized and malformed account numbers are rejected", () => {
  const normalized = normalizeManualTransferAccount({
    bankName: "  Example Bank ",
    accountHolderName: "  Vendor Name ",
    accountNumber: "0012 3456 789",
    accountType: "business",
    branchCode: " 123456 ",
  });
  assert.deepEqual(normalized, {
    bankName: "Example Bank",
    accountHolderName: "Vendor Name",
    accountNumber: "00123456789",
    accountType: "business",
    branchCode: "123456",
  });
  assert.equal(typeof normalizeManualTransferAccount({
    bankName: "Bank",
    accountHolderName: "Vendor",
    accountNumber: "invalid",
    accountType: "personal",
  }), "string");
  assert.equal(typeof normalizeManualTransferAccount(null), "string");
});

test("manual transfers preserve the full vendor amount and reject unsupported delivery recipients", () => {
  assert.equal(manualTransferAmount({
    subtotalCents: 10000,
    deliveryFeeCents: 1200,
    fulfilmentMethod: "delivery",
    deliveryResponsibleParty: "vendor",
  }), 11200);
  assert.equal(manualTransferAmount({
    subtotalCents: 10000,
    deliveryFeeCents: 1200,
    fulfilmentMethod: "delivery",
    deliveryResponsibleParty: "delivery_partner",
  }), null);
  assert.equal(manualTransferAmount({
    subtotalCents: 10000,
    deliveryFeeCents: 0,
    fulfilmentMethod: "collection",
    deliveryResponsibleParty: null,
  }), 10000);
  assert.equal(manualTransferAmount({
    subtotalCents: 10000,
    deliveryFeeCents: 1200,
    fulfilmentMethod: "collection",
    deliveryResponsibleParty: null,
  }), null);
});

test("checkout reconciliation distinguishes partial, fully confirmed, and fully cancelled transfers", () => {
  assert.deepEqual(manualTransferCheckoutState(["confirmed", "pending"]), {
    checkoutStatus: "pending",
    paymentStatus: "pending",
  });
  assert.deepEqual(manualTransferCheckoutState(["confirmed", "confirmed"]), {
    checkoutStatus: "paid",
    paymentStatus: "succeeded",
  });
  assert.deepEqual(manualTransferCheckoutState(["cancelled", "cancelled"]), {
    checkoutStatus: "cancelled",
    paymentStatus: "failed",
  });
});

test("an unchanged account submission does not require approval again", () => {
  const account = {
    bankName: "Example Bank",
    accountHolderName: "Vendor",
    accountNumber: "0012345678",
    accountType: "personal" as const,
    branchCode: null,
  };
  assert.equal(isSameManualTransferAccount(account, { ...account }), true);
  assert.equal(isSameManualTransferAccount(account, { ...account, accountNumber: "0012345679" }), false);
});
