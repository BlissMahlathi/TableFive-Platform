---
name: TableFive settlement state
description: User-selected settlement model and compatibility rule for existing active stores.
---

Use `vendor_payout_accounts` as the canonical payout source. The supplied Supabase snapshot contains only `id`, `store_id`, `provider`, `provider_reference`, and `status` in that table; six approved, active stores have no payout rows. The user selected subaccount split per checkout and asked to keep those listings visible while pausing checkout.

The commission percentage is not approved; 10% is only a code/recommendation default. Any agreed rate must be admin-controlled and documented, never vendor-controlled. Delivery fees follow the party actually responsible for delivery; collection has no fee. Refunds require central, evidence-based review, must not automatically charge vendors, and should reconcile only to provider-confirmed transactions. Subaccount creation does not establish Paystack approval or operational South African marketplace settlement.

**Why:** The supplied schema snapshot has six approved, active stores, zero payout rows, and fewer payout metadata columns than Drizzle expects. Do not fabricate payout verification or hide the existing listings.

**How to apply:** Keep ordering, payout setup/approval, and payment initialization gated until written Paystack settlement confirmation, agreed commercial rules, migration review/approval, and safe refund reconciliation are ready. Do not apply database DDL or perform provider operations without explicit approval.
