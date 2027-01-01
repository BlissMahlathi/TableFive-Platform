# Payout and settlement decisions

## Canonical payout data

`vendor_payout_accounts` is the only payout-account source of truth. The connected Supabase schema has the ten columns represented by `lib/db/src/schema/vendor-onboarding.ts`. It has unique constraints on both `store_id` and `provider_reference`, and `store_id` cascades with its store.

The connected database snapshot contained six approved, active stores and zero payout rows. No payout state is inferred from store status, and no records are created or changed by this implementation. The stores stay listed, but cart insertion, checkout creation, and payment initialization require a verified payout row with a Paystack `ACCT_` subaccount reference.

The `stores` payout fields expected by the previous `vendor-payout.ts` implementation are absent from the connected schema and have been removed from the Drizzle `storesTable`. The old account-holder-only request endpoint is removed because it could create a row that looked pending without validating a bank account or creating a provider subaccount.

## Migration caution

`0003_vendor_payout_onboarding.sql` adds a competing set of payout fields to `stores` and backfills active stores as `payout_verified` with `legacy_active`. That is not proof of bank validation or settlement readiness. The migration has not been applied to the connected schema snapshot and must not be run as written. No replacement migration has been applied or created as part of this code work; review any future DDL against every target environment first.

## Settlement gates

The selected design is subaccount split per checkout. This records the intended model only; it does not establish Paystack approval or operational capability for South African marketplace settlement. A hard code gate currently keeps vendor subaccount setup, payout approval, and Paystack transaction initialization disabled because the database-backed, administrator-controlled financial policy does not exist yet.

The recommended 10% starting commission is not an approved business decision. Do not treat the old migration default or a workspace environment value as an active commission. Commission must be administrator-controlled, auditable, and documented before real payouts.

Delivery fees must go to the party responsible for each delivery. The current schema does not identify whether a vendor, TableFive, or a delivery partner is responsible per order, so the current global `platform`/`vendors` allocation is insufficient and must not enable checkout.

Refunds and disputes should be handled centrally by TableFive, with financial responsibility determined after investigation. The supplied recommendation calls for partial refunds against the original payment, admin decisions, immutable history, and records for vendor liabilities and commission adjustments. Those workflows and a financial-adjustment ledger are not implemented. Allocation of unrecovered payment-processing fees remains unresolved.

The current environment settings are not sufficient to enable settlement:

- `TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED=true`
- `TABLEFIVE_PAYSTACK_SETTLEMENT_CONFIRMED=true` after written provider confirmation
- `TABLEFIVE_SPLIT_SETTLEMENT_ENABLED=true`
- `TABLEFIVE_REFUND_ALLOCATION=platform`, `vendors`, or `manual`
- `TABLEFIVE_DELIVERY_FEE_ALLOCATION=platform` or `vendors`
- `TABLEFIVE_VENDOR_COMMISSION_PERCENT` between 0 and 100

Do not set these values to enable real payouts. The current policy implementation does not provide administrator-managed commission, per-order delivery responsibility, or cause-based refund allocation. Do not infer a configured commission from a local `.env` file.

## Current behavior and remaining approval

The vendor UI calls the generated bank-list, validate-account, and setup endpoints. It only displays the bank form when the server reports payout setup enabled. The admin review queue uses the same payout table and cannot approve an account unless a validated Paystack subaccount exists and the settlement gates are ready.

The checkout creation flow groups orders by store. The split calculation is a gated prototype: it uses food subtotals, a configured commission, and one global delivery-fee allocation, which does not meet the required per-order responsibility rules. The allocation is stored with payment initialization metadata. Repeated initialization returns the saved authorization URL; an uncertain provider response requires manual reconciliation instead of another provider call.

No live Paystack API calls or database writes were executed. Confirm Paystack's supported South African settlement structure and agree commission, delivery-fee, refund, and dispute handling before enabling the gates. Full end-to-end tests still need a provider sandbox and a disposable test database.
