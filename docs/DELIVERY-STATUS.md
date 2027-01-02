# TableFive delivery status

This tracks the supplied master requirements against the current repository. “Partial” means the core exists but one or more named requirements remain incomplete. A phase is not complete until its workflows and permissions are verified end to end.

## Phase 1 — Foundation

**Partial.** pnpm workspace, PostgreSQL schema, Clerk sign-in, server-side role checks, first-admin bootstrap, API contract/code generation, design system, marketplace routes and admin overview exist. Local and production environment setup, database migrations, account lifecycle, rate limiting, security headers, recovery/backup, and end-to-end workflow coverage remain.

## Phase 2 — Vendor onboarding

**In progress.** Customers can resume server-saved guided drafts, submit business/contact/location/operations details, accept vendor terms, upload verification documents for admin-configured requirements (stored privately in Cloudflare R2), view review status and notes, and resubmit after `info_required` or `rejected`. Admins can configure document requirements/retention, inspect/review/download uploaded documents, request information, decline, or approve; approval creates a store in setup and grants vendor access in one transaction. Approved vendors can complete their menu and operational profile. Payout state uses `vendor_payout_accounts`; the banking UI calls generated bank-list, validation, and setup endpoints, but the form stays disabled until written settlement confirmation and the commercial rules are configured. Admin verification requires a validated provider subaccount and the same settlement gate. The six existing active stores remain publicly listed without fabricated payout rows, while cart and checkout actions pause until the gate is explicitly approved. New admin commission/delivery policy controls and case-based refund review are implemented behind an unapplied additive migration. Missing: written Paystack confirmation, an agreed commission rate and settlement policy, migration review/application approval, and end-to-end workflow coverage.

## Phase 3 — Food management

**Partial.** Vendors can manage their own categories (one level of subcategories), dishes, WebP-processed photos (R2), store logo, cover photograph, full store profile/operating hours/fulfilment settings, versioned time-based delivery and collection rules, modifier groups/options, availability, and stock quantity after approval. Time-based rules require the reviewed migrations `0004_financial_policy_and_refunds.sql`, `0005_vendor_direct_transfers.sql`, and `0006_time_based_delivery.sql` in order, plus explicit `TABLEFIVE_DELIVERY_RULES_ENABLED=true`; legacy store settings remain the fallback. Admins can manage global categories and moderate product visibility. Missing: deeper nested categories and disposable-database concurrency tests.

## Phase 4 — Customer storefront

**Partial.** Home, search/filter, vendor storefront, product detail, dynamic modifier totals, special instructions, persistent multi-vendor shopping cart (grouped by vendor), inline cart customisation editing, account management and responsive layouts exist. Reorder adds current, available products and explicitly does not guess historical modifier selections. Customer checkout now supports explicit GPS permission, per-vendor delivery quotes, schedule status, fees, radius/minimum outcomes, and next-opening times; exact customer coordinates are saved only with delivery orders, while vendor coordinates stay private. These time-based rules remain inactive until migration `0006_time_based_delivery.sql` is reviewed/applied and the rollout flag is enabled. Missing: favourites/recommendations, full cost transparency (service/discount totals at checkout), customer/vendor contact paths and database concurrency/E2E verification.

## Phase 5 — Orders and payments

**In progress.** Multi-vendor checkout (`POST /api/checkout`) implements one parent checkout and separate vendor orders with immutable item/modifier snapshots and timestamped status history. For each vendor with an active versioned delivery rule, checkout revalidates the active window, location, radius, minimum, fee, and rule version, while preserving delivery-responsibility snapshots and the existing payment gates. Legacy vendors retain their previous static behavior. Paystack and direct-transfer checkout remain gated by their respective approval/readiness flags; no live Paystack operation was performed. Customer/vendor/admin refund casework and strict case-linked webhook reconciliation are implemented without a refund API call or automatic vendor charge. Missing: written provider confirmation, an agreed commission rate and settlement policy, reviewed/applied database migrations, sandbox verification, and full end-to-end tests.

## Phase 6 — Administration

**Partial.** Admin overview, user role management, vendor application review, payout review, onboarding readiness queue, store suspension/reactivation, audit log, versioned commission drafts, delivery responsibility controls, and refund case decisions exist. Financial-policy controls require the unapplied additive migration. Missing: global category/product moderation, order operations, financial reports, delivery monitoring, configuration and export tools.

## Phase 7 — Advanced functionality

**In progress.** Post-purchase reviews (one per delivered/completed order, admin moderation), aggregate public review ratings, in-app notifications, vendor sharing/QR links, reorder, vendor/admin analytics and real notification producers exist. Public reviews no longer expose customer names. Missing: promotions, email/push delivery, complete DB-side search/paging contract coverage and end-to-end notification tests.

## Phase 8 — Mobile

**Not started.** The API-first structure is present, but a customer-only Android/iOS client and mobile auth/workflow verification remain.

## Phase 9 — Production readiness

**In progress.** Security headers, API rate limiting, unit coverage, and [`docs/COMPLIANCE-AND-LAUNCH.md`](COMPLIANCE-AND-LAUNCH.md) are in place. Missing: end-to-end workflow tests, verified sandbox payment/refund callbacks, backups and restore drills, migration approval, and formal legal compliance review.

## Current security decisions

- Vendor menu access is scoped on the server to the signed-in owner’s approved store.
- Vendor applications are private to their applicant and administrators until approval.
- Approval and role provisioning are atomic and audited.
- Verification document uploads are gated by admin-configured requirements and retention periods. Files are stored privately in Cloudflare R2, validated by magic bytes, streamed only through authenticated applicant/admin routes with `private, no-store` headers, and cleaned up via the `purge-expired-documents` script.
- Do not claim POPIA or other legal compliance from implementation alone. Legal and operational review is still required.
