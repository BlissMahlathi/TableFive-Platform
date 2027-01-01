# TableFive architecture

## System shape
- `artifacts/tablefive`: web app (storefront, account, vendor and admin areas).
- `artifacts/api-server`: the single REST API. All business rules live here so a future mobile app reuses them.
- `lib/api-spec/openapi.yaml`: the API contract. Web (and later mobile) clients are generated from it.
- `lib/db`: PostgreSQL schema (Drizzle).
- `scripts/src/seed-sample.ts`: demonstration data, flagged `isSample`.

## Roles and permissions
| Role | Can |
| --- | --- |
| Visitor | Browse approved vendors and products |
| Customer (default on sign-up) | Visitor, plus own account |
| Vendor | Manage the menu and orders of their own approved store only (`/api/vendor/*`) |
| Administrator | Platform overview, users, role changes (audited) |

Sign-in is managed by Clerk (passwords, email verification, recovery). Roles live in our database and are checked on the server.
The first administrator is any verified email listed in the `ADMIN_EMAILS` environment variable. The grant is applied once per account.
You cannot change your own role, so an administrator cannot lock themselves out. Mobile will authenticate with bearer tokens.

## Vendor application and onboarding
Customers complete a guided application with business, contact/location, operations, verification, and review steps. Partial drafts are saved server-side and can be resumed; final submission requires complete contact details, opening days, any delivery radius, required documents, and vendor-terms acceptance. Application data stays private to the applicant and administrators until approval.
Review states are `submitted`, `under_review`, `info_required`, `approved`, and `rejected`. Applicants can resubmit after `info_required` or `rejected`. Approval creates the store, promotes the account to vendor, and starts store setup in one database transaction. Review decisions are written to the admin audit log.

Approval and activation are separate. New stores use `in_progress`, `ready_for_activation`, and `active` setup states; only approved, active stores with published products are listed publicly. Vendors complete their menu, operational profile, and payout verification before activation. `vendor_payout_accounts` is the canonical payout state; it stores the provider reference and review state, never raw bank or identity numbers. Listings remain visible for the six existing active stores, but cart and checkout actions pause until a verified payout row is present. No legacy payout rows are synthesized.

The guided application collects business, contact, location, and initial operational details. Document types and retention are configured by an administrator; secure uploads must remain disabled until at least one requirement and its retention period are configured. Verification files must be kept in private object storage, accessible only to the applicant and administrators, and removed when their configured retention expires. Application and payout data are personal information and need account deletion and retention policies before production.

## Core relationships
- user 1-n store (owner); store 1-n product; category 1-n subcategory; category 1-n product.
- product n-n modifier group; group 1-n option. Groups belong to one store.
- audit log n-1 user.
- Money is stored as integer cents (ZAR). Only approved stores with `active` setup status and published products are public.

New food photos are decoded, resized and converted to WebP by the API, then stored in private Cloudflare R2. Public product images are served through the API; verification documents remain private. Existing `product_photos` rows with PostgreSQL bytes remain readable and are not bulk-migrated. See `docs/STORAGE.md` for configuration and access rules.
Marketplace categories (no store) appear in browsing; a vendor's own categories appear on their storefront.

See `docs/DELIVERY-STATUS.md` for the requirement-by-requirement phase status.

## Decision: multi-vendor checkout
One customer checkout will create a separate order per vendor, under one parent checkout and one payment.
Each vendor sees only their own order; refunds and fulfilment reconcile per vendor order.

## Decision: campus delivery and payments
TableFive includes campus delivery: admin-managed drop zones, scheduled delivery waves, a flat fee, no menu markup, pickup PINs and group orders.
It sits alongside collection and vendor delivery. Payments use Paystack (test mode during development), connected with the owner's own keys.

## External services (later phases)
Evaluate a South African payment provider behind a payment adapter, test mode first; private S3-compatible object storage for verification files and business imagery; an email provider for notifications. Provider credentials must stay server-side.

## Risks
- TableFive's intended settlement flow is subaccount split per checkout, but written confirmation of Paystack's supported South African marketplace arrangement is still required. Commission, delivery-fee, and refund allocation must also be explicitly configured. Payout setup, admin approval, and transaction initialization fail closed until all settlement gates are set.
- `lib/db/migrations/0003_vendor_payout_onboarding.sql` describes a second, store-column payout model that is not present in the connected Supabase schema. Its backfill labels every active store payout-verified without evidence. Do not run it; review its compatibility and replace/deprecate it before any schema deployment.
- Verification documents contain personal information (POPIA): restricted access and a retention policy are needed.
- Delivery operations are manual until a partner is integrated. No GPS tracking is claimed.
- Search and listing queries load the whole catalogue; move to database-side search and paging before it grows.
- No rate limiting or automated tests yet.

## Milestones
1. Foundation (partial)  2. Vendor onboarding (in progress)  3. Food management (partial)  4. Storefront and cart
5. Orders and payments  6. Administration  7. Reviews, promotions, notifications  8. Mobile  9. Production readiness (including legal and compliance review)
