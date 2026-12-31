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
| Vendor | Manage the menu of their own approved store only (`/api/vendor/*`) |
| Administrator | Platform overview, users, role changes (audited) |

Sign-in is managed by Clerk (passwords, email verification, recovery). Roles live in our database and are checked on the server.
The first administrator is any verified email listed in the `ADMIN_EMAILS` environment variable. The grant is applied once per account.
You cannot change your own role, so an administrator cannot lock themselves out. Mobile will authenticate with bearer tokens.

## Core relationships
- user 1-n store (owner); store 1-n product; category 1-n subcategory; category 1-n product.
- product n-n modifier group; group 1-n option. Groups belong to one store.
- audit log n-1 user.
- Money is stored as integer cents (ZAR). Only `approved` stores and published products are public.

Food photos are downsized in the browser and stored in Postgres (`product_photos`), because App Storage could not be provisioned when this was built.
Marketplace categories (no store) appear in browsing; a vendor's own categories appear on their storefront.

Later phases: applications and documents (2); carts, orders, order items with a price and modifier snapshot, payments, deliveries (5); reviews, promotions, notifications (7).

## Decision: multi-vendor checkout
One customer checkout will create a separate order per vendor, under one parent checkout and one payment.
Each vendor sees only their own order; refunds and fulfilment reconcile per vendor order.

## Decision: campus delivery and payments
TableFive includes campus delivery: admin-managed drop zones, scheduled delivery waves, a flat fee, no menu markup, pickup PINs and group orders.
It sits alongside collection and vendor delivery. Payments use Paystack (test mode during development), connected with the owner's own keys.

## External services (later phases)
Paystack behind a payment adapter, test mode first; object storage for uploads and verification documents; an email provider for notifications.

## Risks
- Splitting one payment across vendors (payouts, commission) needs Paystack split payments and vendor subaccounts (not yet verified for this account).
- Verification documents contain personal information (POPIA): restricted access and a retention policy are needed.
- Delivery operations are manual until a partner is integrated. No GPS tracking is claimed.
- Search and listing queries load the whole catalogue; move to database-side search and paging before it grows.
- No rate limiting or automated tests yet.

## Milestones
1. Foundation (current)  2. Vendor onboarding  3. Food management  4. Storefront and cart
5. Orders and payments  6. Administration  7. Reviews, promotions, notifications  8. Mobile  9. Production readiness (including legal and compliance review)
