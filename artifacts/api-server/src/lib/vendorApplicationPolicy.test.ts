import assert from "node:assert/strict";
import test from "node:test";
import type { VendorApplicationInput } from "@workspace/api-zod";
import {
  canResubmitVendorApplication,
  canReviewVendorApplication,
  detectVendorDocumentMime,
  normalizeVendorApplication,
  safeDocumentFileName,
} from "./vendorApplicationPolicy";

const valid: VendorApplicationInput = {
  storeName: "  Sunday Plate  ",
  description: "A small home kitchen serving fresh meals to our neighbourhood.",
  businessType: "Home kitchen",
  area: "  Braamfontein ",
  opensAt: "09:00",
  closesAt: "17:00",
  prepMinutes: 25,
  offersDelivery: false,
  offersCollection: true,
  deliveryFeeCents: 2500,
};

test("normalizes public business details and drops an unused delivery fee", () => {
  assert.deepEqual(normalizeVendorApplication(valid), {
    ...valid,
    storeName: "Sunday Plate",
    area: "Braamfontein",
    deliveryFeeCents: 0,
  });
});

test("rejects applications without a fulfilment method", () => {
  assert.equal(normalizeVendorApplication({ ...valid, offersCollection: false }), "Choose delivery, collection, or both");
});

test("checks minimum detail after whitespace is removed", () => {
  assert.equal(normalizeVendorApplication({ ...valid, storeName: " A " }), "Business name, description, business type, and area need more detail");
});

test("only drafts, returned applications, or declined applications can be submitted", () => {
  assert.equal(canResubmitVendorApplication("draft"), true);
  assert.equal(canResubmitVendorApplication("info_required"), true);
  assert.equal(canResubmitVendorApplication("rejected"), true);
  assert.equal(canResubmitVendorApplication("submitted"), false);
  assert.equal(canResubmitVendorApplication("approved"), false);
});

test("admins can only review active applications", () => {
  assert.equal(canReviewVendorApplication("submitted"), true);
  assert.equal(canReviewVendorApplication("under_review"), true);
  assert.equal(canReviewVendorApplication("info_required"), false);
  assert.equal(canReviewVendorApplication("approved"), false);
});

test("detects allowed document bytes instead of trusting the supplied MIME type", () => {
  assert.equal(detectVendorDocumentMime(Buffer.from("%PDF-1.7\n")), "application/pdf");
  assert.equal(detectVendorDocumentMime(Buffer.from("not a pdf")), null);
});

test("removes path separators and control characters from uploaded file names", () => {
  assert.equal(safeDocumentFileName("..%2F..%2Fbusiness.pdf"), ".._.._business.pdf");
  assert.equal(safeDocumentFileName("\n"), "vendor-document");
});
