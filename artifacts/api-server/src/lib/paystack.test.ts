import assert from "node:assert/strict";
import test from "node:test";
import { calculateDynamicSplit, calculatePolicyDrivenSplit } from "./paystack";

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

test("policy-driven split reconciles vendor, platform, and delivery-partner recipients", () => {
  const result = calculatePolicyDrivenSplit({
    reference: "checkout-policy-test",
    name: "TableFive policy test",
    checkoutTotalCents: 37_200,
    orders: [
      {
        storeId: 1,
        vendorSubaccountCode: "ACCT_vendor_one",
        foodSubtotalCents: 10_000,
        commissionRateBps: 1_000,
        commissionCents: 1_000,
        fulfilmentMethod: "delivery",
        deliveryFeeCents: 500,
        deliveryAllocation: {
          responsibleParty: "vendor",
          deliveryFeeCents: 500,
          coordinationFeeCents: 0,
          recipientAmountCents: 500,
        },
      },
      {
        storeId: 2,
        vendorSubaccountCode: "ACCT_vendor_two",
        foodSubtotalCents: 20_000,
        commissionRateBps: 1_000,
        commissionCents: 2_000,
        fulfilmentMethod: "delivery",
        deliveryFeeCents: 700,
        deliveryAllocation: {
          responsibleParty: "platform",
          deliveryFeeCents: 700,
          coordinationFeeCents: 0,
          recipientAmountCents: 700,
        },
      },
      {
        storeId: 3,
        vendorSubaccountCode: "ACCT_vendor_three",
        foodSubtotalCents: 5_000,
        commissionRateBps: 1_000,
        commissionCents: 500,
        fulfilmentMethod: "delivery",
        deliveryFeeCents: 1_000,
        deliveryAllocation: {
          responsibleParty: "delivery_partner",
          deliveryPartnerSubaccountCode: "ACCT_delivery_partner",
          deliveryFeeCents: 1_000,
          coordinationFeeCents: 100,
          recipientAmountCents: 900,
        },
      },
    ],
  });

  assert.equal(result.platformCommissionCents, 3_500);
  assert.equal(result.platformDeliveryFeesCents, 700);
  assert.equal(result.platformCoordinationFeesCents, 100);
  assert.equal(result.orderShares[0]?.vendorShareCents, 9_500);
  assert.equal(result.orderShares[2]?.deliveryPartnerShareCents, 900);
  assert.deepEqual(result.split.subaccounts.map((item) => item.share), [900, 9_500, 4_500, 18_000]);
  assert.equal(
    result.split.subaccounts.reduce((sum, item) => sum + item.share, 0)
      + result.platformCommissionCents
      + result.platformDeliveryFeesCents
      + result.platformCoordinationFeesCents,
    37_200,
  );
});

test("policy-driven split rejects unknown delivery recipients and collection fees", () => {
  const baseOrder = {
    storeId: 1,
    vendorSubaccountCode: "ACCT_vendor",
    foodSubtotalCents: 10_000,
    commissionRateBps: 1_000,
    commissionCents: 1_000,
    fulfilmentMethod: "delivery" as const,
    deliveryFeeCents: 1_000,
    deliveryAllocation: {
      responsibleParty: "delivery_partner" as const,
      deliveryFeeCents: 1_000,
      coordinationFeeCents: 100,
      recipientAmountCents: 900,
    },
  };

  assert.throws(() => calculatePolicyDrivenSplit({
    reference: "missing-partner",
    name: "Missing partner",
    checkoutTotalCents: 11_000,
    orders: [baseOrder],
  }), /settlement destination is missing/);

  assert.throws(() => calculatePolicyDrivenSplit({
    reference: "collection-fee",
    name: "Collection fee",
    checkoutTotalCents: 11_000,
    orders: [{
      ...baseOrder,
      fulfilmentMethod: "collection",
    }],
  }), /Collection orders cannot include delivery fees/);
});
