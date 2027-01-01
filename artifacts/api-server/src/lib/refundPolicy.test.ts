import assert from "node:assert/strict";
import test from "node:test";
import {
  canAdminTransitionRefundCase,
  canApproveRefund,
  canReplyToRefundCase,
  canUploadRefundEvidence,
  refundAdjustmentType,
  selectUniqueRefundCandidate,
} from "./refundPolicy";

test("refund case transitions follow the investigation and provider-confirmation workflow", () => {
  assert.equal(canAdminTransitionRefundCase("submitted", "under_review"), true);
  assert.equal(canAdminTransitionRefundCase("submitted", "approved"), false);
  assert.equal(canAdminTransitionRefundCase("approved", "refunded"), false);
  assert.equal(canAdminTransitionRefundCase("refund_pending", "refunded"), true);
  assert.equal(canAdminTransitionRefundCase("closed", "under_review"), false);
});

test("refund webhook matching requires one exact pending amount", () => {
  const first = { id: 1, amountCents: 2500 };
  const second = { id: 2, amountCents: 4000 };
  assert.deepEqual(selectUniqueRefundCandidate([first, second], 2500), {
    kind: "matched",
    candidate: first,
  });
  assert.deepEqual(selectUniqueRefundCandidate([first], 2400), { kind: "unmatched" });
  assert.deepEqual(selectUniqueRefundCandidate([first, { ...first, id: 3 }], 2500), {
    kind: "ambiguous",
  });
});

test("refund responsibility maps to a ledger classification without executing a charge", () => {
  assert.equal(refundAdjustmentType("vendor"), "vendor_liability");
  assert.equal(refundAdjustmentType("platform"), "platform_loss");
  assert.equal(refundAdjustmentType("delivery_partner"), "delivery_partner_liability");
  assert.equal(refundAdjustmentType("customer"), "customer_liability");
  assert.equal(refundAdjustmentType("unresolved"), null);
});

test("only open cases accept responses and evidence", () => {
  assert.equal(canReplyToRefundCase("under_review"), true);
  assert.equal(canUploadRefundEvidence("awaiting_vendor"), true);
  assert.equal(canReplyToRefundCase("refunded"), false);
  assert.equal(canUploadRefundEvidence("closed"), false);
});

test("refund approval requires a bounded amount and a resolved responsibility", () => {
  assert.equal(canApproveRefund({
    requestedAmountCents: 10000,
    approvedAmountCents: 5000,
    responsibility: "vendor",
  }), true);
  assert.equal(canApproveRefund({
    requestedAmountCents: 10000,
    approvedAmountCents: 0,
    responsibility: "vendor",
  }), false);
  assert.equal(canApproveRefund({
    requestedAmountCents: 10000,
    approvedAmountCents: 10001,
    responsibility: "platform",
  }), false);
  assert.equal(canApproveRefund({
    requestedAmountCents: 10000,
    approvedAmountCents: 5000,
    responsibility: "unresolved",
  }), false);
});
