# Payout and settlement decisions

## Canonical payout data

`vendor_payout_accounts` is the only payout-account source of truth. The connected Supabase schema has the ten columns represented by `lib/db/src/schema/vendor-onboarding.ts`. It has unique constraints on both `store_id` and `provider_reference`, and `store_id` cascades with its store.

The connected database snapshot contained six approved, active stores and zero payout rows. No payout state is inferred from store status, and no records are created or changed by this implementation. The stores stay listed, but cart insertion, checkout creation, and payment initialization require a verified payout row with a Paystack `ACCT_` subaccount reference.

The `stores` payout fields expected by the previous `vendor-payout.ts` implementation are absent from the connected schema and have been removed from the Drizzle `storesTable`. The old account-holder-only request endpoint is removed because it could create a row that looked pending without validating a bank account or creating a provider subaccount.

## Migration caution

`0003_vendor_payout_onboarding.sql` adds a competing set of payout fields to `stores` and backfills active stores as `payout_verified` with `legacy_active`. That is not proof of bank validation or settlement readiness. The migration has not been applied to the connected schema snapshot and must not be run as written. No replacement migration has been applied or created as part of this code work; review any future DDL against every target environment first.

## Settlement gates

The selected design is subaccount split per checkout. This records the intended model only; it does not establish Paystack approval or operational capability for South African marketplace settlement. Vendor subaccount setup, payout approval, and Paystack transaction initialization stay disabled unless the operator explicitly configures all of the following server-side:

- `TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED=true`
- `TABLEFIVE_PAYSTACK_SETTLEMENT_CONFIRMED=true` after written provider confirmation
- `TABLEFIVE_SPLIT_SETTLEMENT_ENABLED=true`
- `TABLEFIVE_REFUND_ALLOCATION=platform`, `vendors`, or `manual`
- `TABLEFIVE_DELIVERY_FEE_ALLOCATION=platform` or `vendors`
- `TABLEFIVE_VENDOR_COMMISSION_PERCENT` between 0 and 100

Do not set these values from a local `.env` assumption. Use the workspace's environment configuration, and do not place provider credentials in frontend code.

## Current behavior and remaining approval

The vendor UI calls the generated bank-list, validate-account, and setup endpoints. It only displays the bank form when the server reports payout setup enabled. The admin review queue uses the same payout table and cannot approve an account unless a validated Paystack subaccount exists and the settlement gates are ready.

The checkout creation flow now groups orders by store and calculates a server-side flat split from each vendor's food subtotal, commission, subaccount, and configured delivery-fee allocation. The split allocation is stored with the payment initialization metadata for reconciliation. Repeated initialization returns the saved authorization URL; an uncertain provider response requires manual reconciliation instead of another provider call.

No live Paystack API calls or database writes were executed. Confirm Paystack's supported South African settlement structure and agree commission, delivery-fee, refund, and dispute handling before enabling the gates. Full end-to-end tests still need a provider sandbox and a disposable test database.
