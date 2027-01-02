# Time-based delivery rules

## Runtime behavior

- A vendor can publish immutable, versioned collection and delivery settings with multiple weekly delivery windows.
- Delivery windows use `Africa/Johannesburg` local time. Start/end comparisons support overnight windows.
- Each delivery quote is calculated independently for each vendor in a multi-vendor cart.
- The API validates the customer location, active window, straight-line radius, vendor minimum, and fee at checkout. Browser quotes are informational; order creation repeats the checks inside the checkout transaction.
- Delivery fees use the active window override when present, otherwise the rule's base fee. The free-delivery threshold is based on that vendor's food subtotal. Collection remains free of delivery fees.
- The existing delivery allocation policy still decides who receives a delivery fee. This feature does not assign fees to TableFive or change the commission policy.

## Privacy and access

- The vendor's exact coordinates are stored in the private delivery-rule table and are not included in public vendor or quote responses.
- The checkout page requests customer location only after an explicit browser permission action. The API uses it only for distance validation; it is not sent to a map or geocoding provider.
- If the customer submits a delivery order using GPS, the coordinates are stored on that order for fulfillment. Order access continues to use the existing customer/vendor authorization checks.
- Vendor rule endpoints require a signed-in approved store owner. Audit records contain store and version identifiers, not coordinates.
- The migration enables RLS on delivery-rule, order, and delivery-allocation tables so browser-facing Supabase roles cannot read the private coordinates or snapshots directly. The app must access them through its authenticated API and its server database role.

## Legacy behavior and activation

- Existing stores keep their current static delivery fields until a vendor saves its first versioned rule set.
- The new database migration is `lib/db/migrations/0006_time_based_delivery.sql`. It depends on the financial tables from `0004_financial_policy_and_refunds.sql` and the compatible nullable policy snapshot from `0005_vendor_direct_transfers.sql`; review and apply the required migrations in order, never run `0006` by itself.
- Migration `0006` enables RLS on tables that hold private locations and fulfillment snapshots. Before applying it, confirm the API database connection uses an owner or RLS-bypassing server role; otherwise, design explicit server-only policies first.
- The migration is deliberately not applied by application startup, merge hooks, or this implementation.
- `TABLEFIVE_DELIVERY_RULES_ENABLED` must remain unset/false until the migration has been reviewed and applied to that environment. With the flag off, public listings, cart, and checkout avoid querying the new tables; the vendor settings endpoint reports that the feature is inactive and refuses writes.
- Only after schema rollout should the environment flag be set to `true`. Do not enable it in production until the migration is separately approved and applied there.

## Verification

The API policy tests cover South African local time, overnight windows, overlap rejection, minimums, radius, fee overrides, free-delivery thresholds, and distance calculations. Database-backed route checks should run against a disposable development database after the migration has been applied; they must not use production data.
