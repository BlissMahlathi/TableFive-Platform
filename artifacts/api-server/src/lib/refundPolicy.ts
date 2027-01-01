export type RefundCaseStatus =
  | "submitted"
  | "awaiting_vendor"
  | "under_review"
  | "approved"
  | "rejected"
  | "refund_pending"
  | "refunded"
  | "escalated"
  | "closed";

const ADMIN_TRANSITIONS: Record<RefundCaseStatus, RefundCaseStatus[]> = {
  submitted: ["under_review", "awaiting_vendor", "rejected", "escalated"],
  awaiting_vendor: ["under_review", "approved", "rejected", "escalated"],
  under_review: ["awaiting_vendor", "approved", "rejected", "escalated"],
  approved: ["refund_pending", "closed"],
  rejected: ["under_review", "closed"],
  refund_pending: ["refunded", "escalated"],
  refunded: ["closed"],
  escalated: ["under_review", "approved", "rejected"],
  closed: [],
};

export function canAdminTransitionRefundCase(
  current: RefundCaseStatus,
  next: RefundCaseStatus,
): boolean {
  return ADMIN_TRANSITIONS[current].includes(next);
}

export function canReplyToRefundCase(status: RefundCaseStatus): boolean {
  return !["refunded", "rejected", "closed"].includes(status);
}

export function canUploadRefundEvidence(status: RefundCaseStatus): boolean {
  return !["refunded", "rejected", "closed"].includes(status);
}

export function canApproveRefund(input: {
  requestedAmountCents: number;
  approvedAmountCents: number | null;
  responsibility: string;
}): boolean {
  return Number.isInteger(input.approvedAmountCents)
    && input.approvedAmountCents !== null
    && input.approvedAmountCents > 0
    && input.approvedAmountCents <= input.requestedAmountCents
    && input.responsibility !== "unresolved";
}

export type RefundAdjustmentType =
  | "vendor_liability"
  | "platform_loss"
  | "delivery_partner_liability"
  | "customer_liability";

export function refundAdjustmentType(responsibility: string): RefundAdjustmentType | null {
  switch (responsibility) {
    case "vendor": return "vendor_liability";
    case "platform": return "platform_loss";
    case "delivery_partner": return "delivery_partner_liability";
    case "customer": return "customer_liability";
    default: return null;
  }
}

export function selectUniqueRefundCandidate<T extends { amountCents: number }>(
  candidates: readonly T[],
  eventAmountCents: number,
): { kind: "matched"; candidate: T } | { kind: "unmatched" } | { kind: "ambiguous" } {
  const matches = candidates.filter((candidate) => candidate.amountCents === eventAmountCents);
  if (matches.length === 1) return { kind: "matched", candidate: matches[0]! };
  return matches.length === 0 ? { kind: "unmatched" } : { kind: "ambiguous" };
}
