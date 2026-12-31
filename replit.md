# TableFive

South African multi-vendor food marketplace, built in phases.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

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

Phase 1: browse vendors and food, customise with live price, accounts and roles, admin area. No cart or ordering yet.
Phase 3: vendors with an approved store manage their menu at `/vendor/menu` (categories, dishes, photos, option groups, availability).

## User preferences

- Follow the user's TableFive requirements document in `attached_assets/` and work phase by phase.

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
