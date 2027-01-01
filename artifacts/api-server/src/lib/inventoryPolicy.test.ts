import assert from "node:assert/strict";
import test from "node:test";
import { shouldRestoreStock } from "./inventoryPolicy";
import { shouldRestoreRefundStock } from "./inventoryPolicy";

test("vendor cancellation restores stock once from a non-terminal state", () => {
  assert.equal(shouldRestoreStock("accepted", "vendor_cancellation"), true);
  assert.equal(shouldRestoreStock("cancelled", "vendor_cancellation"), false);
});

test("payment failure restores only until the order becomes cancelled", () => {
  assert.equal(shouldRestoreStock("pending_payment", "payment_failure"), true);
  assert.equal(shouldRestoreStock("cancelled", "payment_failure"), false);
});

test("refund does not restore cancelled or refunded orders or fulfilled orders", () => {
  assert.equal(shouldRestoreStock("accepted", "refund"), true);
  assert.equal(shouldRestoreStock("cancelled", "refund"), false);
  assert.equal(shouldRestoreStock("refunded", "refund"), false);
  assert.equal(shouldRestoreStock("delivered", "refund"), false);
  assert.equal(shouldRestoreStock("completed", "refund"), false);
});

test("delayed duplicate terminal events cannot request another restoration", () => {
  assert.equal(shouldRestoreStock("cancelled", "vendor_cancellation"), false);
  assert.equal(shouldRestoreStock("cancelled", "payment_failure"), false);
  assert.equal(shouldRestoreStock("refunded", "refund"), false);
});

test("full refund restores a non-fulfilled order", () => {
  assert.equal(shouldRestoreRefundStock({
    orderStatus: "accepted",
    refundResolution: { kind: "full" },
  }), true);
});

test("partial and ambiguous refunds never restore stock automatically", () => {
  assert.equal(shouldRestoreRefundStock({
    orderStatus: "accepted",
    refundResolution: { kind: "partial", itemQuantities: { 7: 1 } },
  }), false);
  assert.equal(shouldRestoreRefundStock({
    orderStatus: "accepted",
    refundResolution: { kind: "ambiguous" },
  }), false);
});

test("delivered, completed, cancelled and refunded states block restoration", () => {
  for (const status of ["delivered", "completed", "cancelled", "refunded"]) {
    assert.equal(shouldRestoreRefundStock({
      orderStatus: status,
      refundResolution: { kind: "full" },
    }), false);
  }
});

test("concurrent terminal transitions only allow one stock claim", () => {
  let status = "accepted";
  let restorations = 0;
  const firstClaim = shouldRestoreStock(status, "vendor_cancellation");
  if (firstClaim) {
    restorations += 1;
    status = "cancelled";
  }
  const delayedClaim = shouldRestoreStock(status, "vendor_cancellation");
  assert.equal(restorations, 1);
  assert.equal(delayedClaim, false);
});

test("full refund and duplicate refund webhook are distinguished", () => {
  let status = "preparing";
  assert.equal(shouldRestoreRefundStock({
    orderStatus: status,
    refundResolution: { kind: "full" },
  }), true);
  status = "refunded";
  assert.equal(shouldRestoreRefundStock({
    orderStatus: status,
    refundResolution: { kind: "full" },
  }), false);
});
