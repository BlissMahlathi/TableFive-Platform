import assert from "node:assert/strict";
import test from "node:test";
import { allowedVendorTransitions, buildOrderTotals, canVendorTransition } from "./orderPolicy";

test("allows valid vendor lifecycle transitions and blocks jumping ahead", () => {
  assert.equal(canVendorTransition("payment_confirmed", "accepted"), true);
  assert.equal(canVendorTransition("accepted", "preparing"), true);
  assert.equal(canVendorTransition("preparing", "ready_for_collection"), true);
  assert.equal(canVendorTransition("pending_payment", "preparing"), false);
  assert.equal(canVendorTransition("pending_payment", "cancelled", "bank_transfer"), true);
  assert.equal(canVendorTransition("pending_payment", "preparing", "bank_transfer"), false);
  assert.equal(canVendorTransition("payment_confirmed", "cancelled", "bank_transfer"), false);
  assert.equal(canVendorTransition("completed", "cancelled"), false);
  assert.deepEqual(allowedVendorTransitions("delivered"), ["completed"]);
});

test("calculates checkout totals applying delivery fee only for delivery orders", () => {
  const totals = buildOrderTotals([
    { subtotalCents: 12000, deliveryFeeCents: 2500, fulfilmentMethod: "delivery" },
    { subtotalCents: 8000, deliveryFeeCents: 3000, fulfilmentMethod: "collection" },
  ]);
  assert.deepEqual(totals, {
    subtotalCents: 20000,
    deliveryFeeCents: 2500,
    totalCents: 22500,
  });
});
