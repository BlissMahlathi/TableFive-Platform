import crypto from "node:crypto";

export type PaymentWebhookEvent = {
  provider: string;
  reference: string;
  status: "succeeded" | "failed" | "refunded";
  amountCents?: number;
  currency?: string;
  metadata: Record<string, unknown>;
};

export interface PaymentAdapter {
  readonly provider: string;
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): PaymentWebhookEvent | null;
}

export type PaystackInitialization = {
  authorizationUrl: string;
  accessCode: string;
  reference: string;
};

export type DynamicSplit = {
  type: "flat" | "percentage";
  bearer_type: "all" | "all-proportional" | "account" | "subaccount";
  name: string;
  reference: string;
  subaccounts: Array<{ subaccount: string; share: number }>;
  bearer_subaccount?: string;
};

export class PaymentInitializationError extends Error {}

/** Prevent replayed or stale events from moving a paid/refunded payment backwards. */
export function shouldIgnorePaymentEvent(
  current: "pending" | "succeeded" | "failed" | "refunded",
  incoming: "succeeded" | "failed" | "refunded",
): boolean {
  return current === "refunded"
    || (current === "succeeded" && incoming !== "refunded")
    || (current === "failed" && incoming === "failed");
}

/**
 * Paystack HMAC-SHA512 webhook verification.
 * Reads PAYSTACK_SECRET_KEY at call time; never trusts unverified redirects.
 */
export const paystackAdapter: PaymentAdapter = {
  provider: "paystack",
  verifyWebhook(rawBody, headers) {
    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) return null;
    const sigHeader = headers["x-paystack-signature"];
    const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
    if (!signature) return null;

    const expected = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
    const a = Buffer.from(signature, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    let payload: {
      event?: string;
      data?: { reference?: string; amount?: number; currency?: string; status?: string };
    };
    try {
      payload = JSON.parse(rawBody.toString("utf8")) as typeof payload;
    } catch {
      return null;
    }
    const reference = payload.data?.reference;
    if (!reference) return null;

    const status = payload.event === "charge.success"
      ? "succeeded"
      : payload.event === "refund.processed"
        ? "refunded"
        : payload.event === "charge.failed"
          ? "failed"
          : null;
    if (!status) return null;

    return {
      provider: "paystack",
      reference,
      status,
      amountCents: typeof payload.data?.amount === "number" ? payload.data.amount : undefined,
      currency: payload.data?.currency,
      metadata: { event: payload.event },
    };
  },
};

/** Starts a hosted Paystack payment. Amounts are ZAR cents, which equal kobo. */
export async function initializePaystackTransaction(input: {
  amountCents: number;
  reference: string;
  email: string;
  callbackUrl?: string;
  split?: DynamicSplit;
}): Promise<PaystackInitialization> {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new PaymentInitializationError("Paystack is not configured");
  if (!Number.isInteger(input.amountCents) || input.amountCents < 1) {
    throw new PaymentInitializationError("Invalid payment amount");
  }

  let response: Response;
  try {
    response = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: input.amountCents,
        currency: "ZAR",
        reference: input.reference,
        email: input.email,
        callback_url: input.callbackUrl,
        ...(input.split ? { split: input.split } : {}),
      }),
    });
  } catch {
    throw new PaymentInitializationError("Paystack could not be reached");
  }

  const payload = await response.json().catch(() => null) as {
    status?: boolean;
    data?: { authorization_url?: string; access_code?: string; reference?: string };
  } | null;
  if (
    !response.ok || !payload?.status || !payload.data?.authorization_url
    || !payload.data.access_code || !payload.data.reference
  ) {
    throw new PaymentInitializationError("Paystack rejected the payment initialization");
  }
  if (payload.data.reference !== input.reference) {
    throw new PaymentInitializationError("Paystack returned a different payment reference");
  }

  return {
    authorizationUrl: payload.data.authorization_url,
    accessCode: payload.data.access_code,
    reference: payload.data.reference,
  };
}

export function getPaymentAdapter(provider: string): PaymentAdapter | null {
  if (provider === "paystack") return paystackAdapter;
  return null;
}
