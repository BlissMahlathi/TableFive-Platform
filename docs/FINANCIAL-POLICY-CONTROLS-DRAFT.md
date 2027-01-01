# TableFive financial policy controls — draft

**Status:** Design proposal only. This document does not approve a commission rate, Paystack settlement, or production database changes.

## Decisions captured from the supplied recommendations

- The user selected subaccount split per checkout as the intended settlement model. Written confirmation that this model is supported for TableFive's South African marketplace is still required.
- The suggested 10% commission is not approved. The commission must be administrator-controlled, recorded with an audit trail, and agreed before real payouts. Leave the rate unset until then; vendors must never choose their own rate.
- Delivery fees go to the party responsible for that delivery. A collection order has no delivery fee. A vendor-delivered order pays the vendor. A TableFive-funded driver arrangement pays TableFive. An independent delivery partner receives the fee less only an agreed coordination charge. Responsibility and recipient must be known per order, not inferred from one marketplace-wide switch.
- TableFive centrally handles refund and dispute requests. Admins investigate evidence and assign responsibility; the system must not automatically charge a vendor because a customer complained.
- Refunds must be processed against the original payment. An order must not become refunded until the provider confirms the refund. Partial refunds must leave unaffected vendor orders and amounts unchanged.
- Unrecovered payment-processing fees should follow verified cause, but the exact rules remain open. Do not encode a default.

## Proposed data model

Use additive, versioned records. Preserve existing checkouts, orders, payments, payout accounts, and their history.

### `financial_policy_versions`

Store administrator-approved policy snapshots instead of reading a commission from an environment variable.

- `id`, `status` (`draft`, `active`, `retired`), `created_at`, `created_by`
- Nullable `commission_rate_bps`; null means no rate has been approved
- `effective_at`, `approved_at`, `approved_by`, and a required change reason
- Explicit policy values for refund/processor-fee allocation only after those rules are agreed
- At most one active version; publishing a change creates a new version rather than editing a version used by existing checkouts

Do not prefill the rate with 10%. A draft may show 10% as a recommendation, but it must remain inactive and clearly labeled until an administrator records approval and the commercial terms are documented.

### `order_delivery_allocations`

Snapshot delivery responsibility and fee distribution for each order at checkout so later policy changes cannot rewrite past financial decisions.

- `order_id`, `responsible_party` (`vendor`, `delivery_partner`, `platform`)
- `recipient_type` and a stable recipient reference
- `delivery_fee_cents`, `coordination_fee_cents`, and the resulting recipient amount
- The applied policy version and creation timestamp

For collection, require a zero delivery fee and no delivery allocation. For a delivery order, reject checkout if responsibility or a valid recipient is unknown. A delivery-partner recipient requires an explicit partner identity and supported settlement destination; do not route it to the vendor or TableFive by fallback.

### Refund and dispute records

Use separate records for case review, provider transactions, and financial consequences:

- `refund_cases`: checkout/order, requester, reason, requested amount, evidence references, status, investigation result, responsibility decision, decision note, and admin decision actor.
- `refund_case_events`: append-only status and decision history with actor and timestamp.
- `refund_transactions`: provider, original payment reference, idempotency key, amount, provider refund reference, status, and confirmation timestamps.
- `financial_adjustments`: append-only vendor/platform/partner liabilities, commission reversals, recovered costs, and unrecovered payment fees linked to the order, payment, case, and provider transaction.
- `disputes` and provider chargeback records can be separate entities if their evidence deadlines and provider states need to differ from customer refund requests.

Store evidence files in private object storage and persist object references and metadata only. Do not use free-form order notes as the financial ledger.

## Proposed permissions and API

- Customer: create and view a case for their own order; upload evidence through the existing private-file flow.
- Vendor: view and respond to cases for their store; cannot decide responsibility, approve refunds, or edit settlement policy.
- Admin: manage policy drafts, publish a policy, review cases, record evidence-based decisions, and initiate an authorized refund.
- System: verify the original payment, use a scoped idempotency key, call the provider outside a database transaction, and mark a refund complete only after provider confirmation.

Keep policy and refund routes behind `requireUser` and `requireAdmin` where appropriate. Vendor/customer routes must verify ownership against the related order. Define request and response contracts in `lib/api-spec/openapi.yaml`, then regenerate both API clients.

## Checkout accounting requirements

Keep amounts separate in the checkout snapshot:

1. Food subtotal per vendor order
2. TableFive commission from the active policy version
3. Delivery fee and its order-specific recipient allocation
4. Any future, separately disclosed service fee
5. Customer total

All values use integer cents. Before payment initialization, verify that the allocations reconcile exactly to the customer total and that every recipient is supported. If a delivery partner or other recipient is not configured for settlement, keep checkout disabled for that allocation rather than silently redirecting its fee.

The current split calculator's global `platform`/`vendors` delivery switch does not satisfy these rules. The hard code gate added in `vendorPayoutOperationsEnabled` must remain closed until the policy and allocation model replaces that prototype.

## Migration and rollout sequence

1. Obtain written Paystack confirmation for the intended South African settlement model, and finalize commission and fee-allocation terms.
2. Review a proposed additive migration against the current Supabase schema. Do not add redundant payout fields to `stores`; continue using `vendor_payout_accounts`.
3. Add policy, delivery-allocation, case, transaction, event, and adjustment records with nullable or draft states. Do not backfill any of the six existing stores as payout-verified.
4. Implement admin policy controls, ownership-checked case routes, customer/vendor case views, OpenAPI contracts, and generated clients.
5. Test allocation math, concurrent policy publishing, refund idempotency, webhook confirmation, partial refunds, authorization, and audit immutability against a disposable database.
6. Run Paystack sandbox tests only after written provider confirmation. Keep production gates closed until legal terms, administrator approval, and sandbox reconciliation are complete.

No migration, seed, Supabase write, or Paystack operation is authorized by this draft.

## Decisions still required before real payouts

- Approved starting commission rate and any vendor-specific exceptions
- Delivery-partner identity, settlement destination, and any coordination fee
- Responsibility and recovery rules for unrecovered payment-processing fees
- Final vendor response and customer dispute time windows; the supplied 24-hour and 48-hour values are recommendations, not approved defaults
- Chargeback evidence, deadlines, fee handling, and final liability rules
- Written confirmation from Paystack that the chosen marketplace settlement flow is supported
