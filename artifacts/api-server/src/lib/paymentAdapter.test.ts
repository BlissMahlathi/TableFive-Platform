import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  initializePaystackTransaction, paystackAdapter, PaymentInitializationError, shouldIgnorePaymentEvent,
} from "./paymentAdapter";

const secret = "test-paystack-secret";
const payload = JSON.stringify({
  event: "charge.success",
  data: { reference: "TF-test-reference", amount: 5700, currency: "ZAR", status: "success" },
});

function withSecret(run: () => void | Promise<void>): Promise<void> {
  const previous = process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY = secret;
  return Promise.resolve()
    .then(run)
    .finally(() => {
      if (previous === undefined) delete process.env.PAYSTACK_SECRET_KEY;
      else process.env.PAYSTACK_SECRET_KEY = previous;
    });
}

test("verifies Paystack webhook signatures and preserves payment details", () => withSecret(() => {
  const signature = crypto.createHmac("sha512", secret).update(payload).digest("hex");
  const event = paystackAdapter.verifyWebhook(Buffer.from(payload), { "x-paystack-signature": signature });
  assert.equal(event?.provider, "paystack");
  assert.equal(event?.reference, "TF-test-reference");
  assert.equal(event?.status, "succeeded");
  assert.equal(event?.amountCents, 5700);
  assert.equal(event?.currency, "ZAR");
}));

test("rejects an invalid Paystack webhook signature", () => withSecret(() => {
  const event = paystackAdapter.verifyWebhook(Buffer.from(payload), { "x-paystack-signature": "invalid" });
  assert.equal(event, null);
}));

test("verifies a refund confirmation webhook without requiring a provider API call", () => withSecret(() => {
  const refundPayload = JSON.stringify({
    event: "refund.processed",
    data: { reference: "TF-refund-test", amount: 1700, currency: "ZAR", status: "processed" },
  });
  const signature = crypto.createHmac("sha512", secret).update(refundPayload).digest("hex");
  const event = paystackAdapter.verifyWebhook(Buffer.from(refundPayload), {
    "x-paystack-signature": signature,
  });
  assert.equal(event?.status, "refunded");
  assert.equal(event?.reference, "TF-refund-test");
  assert.equal(event?.amountCents, 1700);
  assert.equal(event?.currency, "ZAR");
}));

test("does not initialize Paystack when the secret is not configured", async () => {
  const previous = process.env.PAYSTACK_SECRET_KEY;
  delete process.env.PAYSTACK_SECRET_KEY;
  try {
    await assert.rejects(
      initializePaystackTransaction({ amountCents: 5700, reference: "TF-test-reference", email: "student@example.com" }),
      PaymentInitializationError,
    );
  } finally {
    if (previous !== undefined) process.env.PAYSTACK_SECRET_KEY = previous;
  }
});

test("ignores duplicate and stale payment events without downgrading financial state", () => {
  assert.equal(shouldIgnorePaymentEvent("succeeded", "failed"), true);
  assert.equal(shouldIgnorePaymentEvent("succeeded", "succeeded"), true);
  assert.equal(shouldIgnorePaymentEvent("refunded", "succeeded"), true);
  assert.equal(shouldIgnorePaymentEvent("failed", "failed"), true);
  assert.equal(shouldIgnorePaymentEvent("succeeded", "refunded"), false);
  assert.equal(shouldIgnorePaymentEvent("failed", "succeeded"), false);
});
