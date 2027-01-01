import assert from "node:assert/strict";
import test from "node:test";
import {
  canSubmitBankDetails,
  normalizeBankAccountSubmission,
  vendorCanSell,
  vendorPayoutOperationsEnabled,
} from "./vendorPayoutPolicy";

const gateVariables = [
  "TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED",
  "TABLEFIVE_PAYSTACK_SETTLEMENT_CONFIRMED",
  "TABLEFIVE_SPLIT_SETTLEMENT_ENABLED",
  "TABLEFIVE_REFUND_ALLOCATION",
  "TABLEFIVE_DELIVERY_FEE_ALLOCATION",
  "TABLEFIVE_VENDOR_COMMISSION_PERCENT",
] as const;

function withConfiguredSettlement(run: () => void) {
  const original = Object.fromEntries(gateVariables.map((key) => [key, process.env[key]]));
  process.env.TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED = "true";
  process.env.TABLEFIVE_PAYSTACK_SETTLEMENT_CONFIRMED = "true";
  process.env.TABLEFIVE_SPLIT_SETTLEMENT_ENABLED = "true";
  process.env.TABLEFIVE_REFUND_ALLOCATION = "manual";
  process.env.TABLEFIVE_DELIVERY_FEE_ALLOCATION = "platform";
  process.env.TABLEFIVE_VENDOR_COMMISSION_PERCENT = "10";
  try {
    run();
  } finally {
    for (const key of gateVariables) {
      const value = original[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("vendors remain unable to sell until settlement and provider refund reconciliation are approved", () => {
  const store = { status: "approved", setupStatus: "active" };
  assert.equal(vendorCanSell(store), false);
  withConfiguredSettlement(() => {
    assert.equal(vendorCanSell(store, {
      status: "pending_verification",
      providerReference: "ACCT_pending",
    }), false);
    assert.equal(vendorCanSell(store, {
      status: "verified",
      providerReference: "PAYOUT-1-not-a-subaccount",
    }), false);
    assert.equal(vendorCanSell(store, {
      status: "verified",
      providerReference: "ACCT_verified",
    }), false);
    assert.equal(vendorCanSell({ ...store, setupStatus: "in_progress" }, {
      status: "verified",
      providerReference: "ACCT_verified",
    }), false);
  });
});

test("payout setup requires approval and no existing payout request", () => {
  assert.equal(canSubmitBankDetails({ status: "approved" }), true);
  assert.equal(canSubmitBankDetails({ status: "pending" }), false);
  assert.equal(canSubmitBankDetails({ status: "approved" }, {
    status: "pending_verification",
  }), false);
  assert.equal(canSubmitBankDetails({ status: "approved" }, {
    status: "action_required",
  }), false);
});

test("bank input validation rejects malformed details and normalizes account numbers", () => {
  const invalid = normalizeBankAccountSubmission({
    bankCode: "bank",
    bankName: "Bank",
    accountHolderName: "Vendor",
    accountNumber: "1234",
    accountType: "personal",
  });
  assert.equal(typeof invalid, "string");

  const valid = normalizeBankAccountSubmission({
    bankCode: "123",
    bankName: "Bank",
    accountHolderName: "Vendor Name",
    accountNumber: "12345678",
    accountType: "personal",
  });
  assert.equal(typeof valid, "object");
  if (typeof valid !== "string") {
    assert.equal(valid.accountNumber, "12345678");
  }
});

test("environment flags cannot enable payout operations without written provider approval", () => {
  const original = Object.fromEntries(gateVariables.map((key) => [key, process.env[key]]));
  for (const key of gateVariables) delete process.env[key];
  try {
    assert.equal(vendorPayoutOperationsEnabled(), false);
    withConfiguredSettlement(() => assert.equal(vendorPayoutOperationsEnabled(), false));
    process.env.TABLEFIVE_VENDOR_COMMISSION_PERCENT = "not-a-rate";
    assert.equal(vendorPayoutOperationsEnabled(), false);
  } finally {
    for (const key of gateVariables) {
      const value = original[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
