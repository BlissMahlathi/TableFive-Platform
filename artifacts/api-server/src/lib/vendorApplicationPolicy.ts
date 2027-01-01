import type { VendorApplicationInput } from "@workspace/api-zod";

export function normalizeVendorApplication(input: VendorApplicationInput): VendorApplicationInput | string {
  const normalized = {
    ...input,
    storeName: input.storeName.trim(),
    description: input.description.trim(),
    businessType: input.businessType.trim(),
    area: input.area.trim(),
    deliveryFeeCents: input.offersDelivery ? input.deliveryFeeCents : 0,
  };
  if (normalized.storeName.length < 2 || normalized.description.length < 20 || normalized.businessType.length < 2 || normalized.area.length < 2) {
    return "Business name, description, business type, and area need more detail";
  }
  if (!normalized.offersDelivery && !normalized.offersCollection) {
    return "Choose delivery, collection, or both";
  }
  return normalized;
}

export function canResubmitVendorApplication(status: string): boolean {
  return status === "draft" || status === "info_required" || status === "rejected";
}

export function canReviewVendorApplication(status: string): boolean {
  return status === "submitted" || status === "under_review";
}

export function detectVendorDocumentMime(data: Buffer): string | null {
  if (data.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export function safeDocumentFileName(raw: string): string {
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { decoded = raw; }
  const sanitized = decoded.replace(/[\u0000-\u001f\u007f/\\"]+/g, "_").trim().replace(/^_+|_+$/g, "").slice(0, 120);
  return sanitized || "vendor-document";
}
