import assert from "node:assert/strict";
import test from "node:test";
import { calculateDynamicSplit } from "./paystack";

const vendorRows = [
  {
    storeId: 11,
    subaccountCode: "ACCT_vendor_a",
    foodSubtotalCents: 10_000,
    commissionRate: 10,
    deliveryFeeCents: 250,
  },
  {
    storeId: 12,
    subaccountCode: "ACCT_vendor_b",
    foodSubtotalCents: 15_000,
    commissionRate: 10,
    deliveryFeeCents: 400,
  },
];

test("calculates per-vendor commissions and leaves configured delivery fees with platform", () => {
  const result = calculateDynamicSplit({
    reference: "checkout-reference",
    name: "TableFive checkout",
    deliveryFeeAllocation: "platform",
    vendors: vendorRows,
  });

  assert.deepEqual(result.shares.map((share) => share.vendorShareCents), [9_000, 13_500]);
  assert.equal(result.platformCommissionCents, 2_500);
  assert.equal(result.platformDeliveryFeesCents, 650);
  assert.deepEqual(result.split.subaccounts.map((share) => share.share), [9_000, 13_500]);
  assert.equal(result.shares.reduce((sum, share) => sum + share.vendorShareCents, 0)
    + result.platformCommissionCents + result.platformDeliveryFeesCents, 25_650);
});

test("adds delivery fees to vendor shares when that allocation is configured", () => {
  const result = calculateDynamicSplit({
    reference: "checkout-reference",
    name: "TableFive checkout",
    deliveryFeeAllocation: "vendors",
    vendors: vendorRows,
  });

  assert.deepEqual(result.shares.map((share) => share.vendorShareCents), [9_250, 13_900]);
  assert.equal(result.platformCommissionCents, 2_500);
  assert.equal(result.platformDeliveryFeesCents, 0);
  assert.equal(result.shares.reduce((sum, share) => sum + share.vendorShareCents, 0)
    + result.platformCommissionCents, 25_650);
});

test("uses cent-accurate rounding and rejects missing subaccounts", () => {
  const rounded = calculateDynamicSplit({
    reference: "checkout-reference",
    name: "TableFive checkout",
    deliveryFeeAllocation: "platform",
    vendors: [{
      storeId: 11,
      subaccountCode: "ACCT_vendor_a",
      foodSubtotalCents: 101,
      commissionRate: 12.5,
      deliveryFeeCents: 0,
    }],
  });
  assert.equal(rounded.platformCommissionCents, 13);
  assert.equal(rounded.shares[0]?.vendorShareCents, 88);
  assert.throws(() => calculateDynamicSplit({
    reference: "checkout-reference",
    name: "TableFive checkout",
    deliveryFeeAllocation: "platform",
    vendors: [{
      storeId: 11,
      subaccountCode: "PAYOUT-11-pending",
      foodSubtotalCents: 100,
      commissionRate: 10,
      deliveryFeeCents: 0,
    }],
  }), /valid Paystack subaccount/);
});
