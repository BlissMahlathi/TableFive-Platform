# Payout and settlement decisions

## Canonical payout data

`vendor_payout_accounts` is the only payout-account source of truth. The supplied live Supabase snapshot contains only `id`, `store_id`, `provider`, `provider_reference`, and `status`; Drizzle also expects holder/review/timestamp metadata. The live table has unique constraints on both `store_id` and `provider_reference`, and `store_id` cascades with its store.

The connected database snapshot contained six approved, active stores and zero payout rows. No payout state is inferred from store status, and no records are created or changed by this implementation. The stores stay listed, but cart insertion, checkout creation, and payment initialization require a verified payout row with a Paystack `ACCT_` subaccount reference.

The `stores` payout fields expected by the previous `vendor-payout.ts` implementation are absent from the connected schema and have been removed from the Drizzle `storesTable`. The old account-holder-only request endpoint is removed because it could create a row that looked pending without validating a bank account or creating a provider subaccount.

## Migration caution

`0003_vendor_payout_onboarding.sql` adds a competing set of payout fields to `stores` and backfills active stores as `payout_verified` with `legacy_active`. That is not proof of bank validation or settlement readiness. The migration has not been applied to the connected schema snapshot and must not be run as written. Review any replacement DDL against every target environment before approval.

An additive draft, `0004_financial_policy_and_refunds.sql`, now adds the missing nullable payout workflow metadata, policy versions, checkout/order commission snapshots, per-order delivery allocations, refund cases, evidence, refund transactions, events, and financial adjustments. It has not been executed. It adds no payout fields to `stores` and does not backfill or mark any of the six stores verified.

## Settlement gates

The selected design is subaccount split per checkout. This records the intended model only; it does not establish Paystack approval or operational capability for South African marketplace settlement. Admin policy, per-order allocation, and case-linked provider refund reconciliation code now exists, but the additive migration is unapplied and provider refund initiation/exact provider refund-ID validation are incomplete. A hard code gate keeps vendor subaccount setup, payout approval, and Paystack transaction initialization disabled.

The recommended 10% starting commission is not an approved business decision. Do not treat the old migration default or a workspace environment value as an active commission. Commission must be administrator-controlled, auditable, and documented before real payouts.

Delivery fees must go to the party responsible for each delivery. The supplied live schema does not identify delivery responsibility per order. The draft migration adds store policies and immutable per-order allocations; the current global `platform`/`vendors` allocation is insufficient and must not enable checkout.

Refunds and disputes should be handled centrally by TableFive, with financial responsibility determined after investigation. Customer/vendor cases, admin decisions, private evidence, immutable case history, manual-processing records, provider-confirmed adjustment entries, and strict webhook reconciliation are represented in code. The app does not initiate a provider refund or automatically charge a vendor. Allocation of unrecovered payment-processing fees remains unresolved.

The current environment settings are not sufficient to enable settlement. Provider environment flags cannot override the hard code gate:

- `TABLEFIVE_VENDOR_PAYOUT_SETUP_ENABLED=true`
- `TABLEFIVE_PAYSTACK_SETTLEMENT_CONFIRMED=true` after written provider confirmation
- `TABLEFIVE_SPLIT_SETTLEMENT_ENABLED=true`
- `TABLEFIVE_REFUND_ALLOCATION=platform`, `vendors`, or `manual`
- `TABLEFIVE_DELIVERY_FEE_ALLOCATION=platform` or `vendors`
- `TABLEFIVE_VENDOR_COMMISSION_PERCENT` between 0 and 100

Do not set these values to enable real payouts. The new admin commission policy replaces the old environment commission as the intended source of truth. Per-order delivery responsibility is snapshotted, but partner settlement is rejected until its supported recipient is recorded. Refund case decisions do not initiate provider refunds. Do not infer settings from a local `.env` file.

## Temporary manual bank-transfer path

The application now has a separate, vendor-confirmed bank-transfer path. It creates one transfer reference and exact amount per vendor order, keeps multi-vendor checkout pending until every vendor confirms, and records the confirming vendor user and timestamp. This is a vendor attestation, not bank or payment-provider verification. It must not be described as verified payment, and false confirmations remain a financial and fulfillment risk.

This path deducts no commission. An agreed commission is not available, so no code default or vendor-entered commission is used. Collection has no delivery fee. Vendor-responsible delivery can be included only when its delivery policy is configured and `TABLEFIVE_DIRECT_TRANSFER_VENDOR_DELIVERY_ENABLED=true`; platform- or partner-responsible delivery remains unsupported for manual transfers.

The added `0005_vendor_direct_transfers.sql` migration has not been applied. It adds account/transfer records and permits nullable commission-policy links for manual delivery allocations. Before the direct-transfer feature can operate, review and apply the required migrations in order (including `0004_financial_policy_and_refunds.sql` when delivery policies are needed), then set `TABLEFIVE_DIRECT_TRANSFER_ENABLED=true` in the deployment environment. Every vendor must submit their own bank details and receive admin approval; no account is inferred or prefilled for the six existing stores. Keep the flag off until the migration and admin review are complete. Manual delivery additionally requires the configured vendor-delivery gate.

Bank account details are stored in the application database and returned only to the owning vendor, authorized administrators, and the customer on that customer's pending order instructions. The app does not encrypt these fields at the application layer. Review database access, backups, retention, and vendor/customer disclosure terms before collecting real banking information.

Paystack remains separately gated and is not called by manual-transfer checkout. The existing refund-case intake and refund reconciliation still require a successful Paystack payment; they do not yet cover manual vendor transfers. Establish and implement a central manual-transfer refund workflow before accepting real customer payments on this path.

Do not apply the migration, change production data, or enable the feature as part of code review alone.

## Current behavior and remaining approval

The vendor UI calls the generated bank-list, validate-account, and setup endpoints. It only displays the bank form when the server reports payout setup enabled. The admin review queue uses the same payout table and cannot approve an account unless a validated Paystack subaccount exists and the settlement gates are ready.

The checkout creation flow groups orders by store and snapshots the active commission policy on the checkout and each vendor order. Delivery orders require an explicit store responsibility policy and persist an immutable allocation; collection orders have no delivery charge. Payment initialization now builds the split from those snapshots and rejects missing or unsupported recipients rather than reading a global delivery-fee setting. The entire path remains behind the hard code gate. Repeated initialization returns the saved authorization URL; an uncertain provider response requires manual reconciliation instead of another provider call.

Customer and vendor case submission, messages, private evidence, admin investigation decisions, immutable case events, and additive provider refund/adjustment ledger tables are represented. An administrator can record an approved amount for separate manual provider processing; the app does not call Paystack for a refund. A verified refund webhook is matched only to one pending case for the same payment and exact amount. Unmatched or ambiguous events stay in reconciliation; a matched provider confirmation creates an immutable adjustment and updates case/order/payment state. It never charges a vendor. Provider refund IDs and sandbox end-to-end behavior still need validation.

No live Paystack API calls or database writes were executed. Confirm Paystack's supported South African settlement structure and agree commission, delivery-fee, refund, and dispute handling before enabling any gate. The migration needs review and explicit approval before application. Full end-to-end tests still need a provider sandbox and a disposable test database.
