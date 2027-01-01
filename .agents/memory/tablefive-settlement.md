---
name: TableFive settlement state
description: User-selected settlement model and compatibility rule for existing active stores.
---

Use `vendor_payout_accounts` as the canonical payout source. The user selected subaccount split per checkout and asked to keep the six existing active stores listed while pausing checkout until payout and settlement are ready.

**Why:** The connected schema snapshot had six approved, active stores and zero payout rows. Do not fabricate payout verification or hide the existing listings.

**How to apply:** Keep ordering and payment initialization gated until written Paystack settlement confirmation and explicit commission, delivery-fee, and refund rules are configured. Do not apply database DDL or perform provider operations without explicit approval.
