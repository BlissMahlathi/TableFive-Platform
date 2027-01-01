# TableFive

South African multi-vendor food marketplace, built in phases.

## Run & Operate

- `cp .env.example .env` — create local settings, then add a real Postgres URL and Clerk test keys
- `pnpm install` — install workspace dependencies
- `set -a && . ./.env && set +a && pnpm --filter @workspace/db run push` — create/update the local database schema
- `pnpm dev` — run the web app on port 5173 and API on port 5000
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and `VITE_CLERK_PUBLISHABLE_KEY`

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

See `docs/ARCHITECTURE.md`. Sample data: `pnpm --filter @workspace/scripts run seed-sample`.

## Architecture decisions

- Managed sign-in (Clerk); roles in our database; first admin via `ADMIN_EMAILS`.
- One checkout will create one order per vendor.

## Product

The full product requirements are supplied in the current TableFive master specification. Track delivery against `docs/DELIVERY-STATUS.md` and the architecture decisions in `docs/ARCHITECTURE.md`.
Current active slice: Phase 2 vendor onboarding. Phase 3 menu management and part of Phase 4 storefront already exist but remain partial per the delivery status.

## Product scope

- Work phase by phase from `docs/ARCHITECTURE.md`; keep security, privacy, and authorization in scope for each feature.
- Vendor document requirements and retention are administrator-configurable. Keep uploads disabled until configured, then use private object storage with server-side authorization and expiry cleanup.

## Gotchas

- After changing `lib/api-spec/openapi.yaml`, run `pnpm --filter @workspace/api-spec run codegen` before typechecking or editing generated clients.
- Vendor approval does not publish a store. New stores must complete setup, payout verification, and activation; only `setup_status = 'active'` stores are public.
- Apply `lib/db/migrations/0002_vendor_onboarding.sql` only after backing up the target database. It backfills existing approved stores as active and adds the onboarding/payout workflow.

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
