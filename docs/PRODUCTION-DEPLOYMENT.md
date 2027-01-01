# TableFive production deployment

This is a manual deployment runbook. Do not enable live Paystack settlement or run database migrations automatically.

## Prerequisites

- PostgreSQL with a dedicated application role and TLS.
- Clerk production instance and verified administrator emails.
- Private Cloudflare R2 bucket.
- A separate staging environment and disposable database for provider tests.
- Automated PostgreSQL backups and a tested restore procedure.

## Configuration

Copy `.env.example` to `.env` only on the deployment host. Never commit `.env`.

Required for startup:

- `DATABASE_URL`
- `PORT`
- `CLERK_SECRET_KEY`
- `CLERK_PUBLISHABLE_KEY`
- `VITE_CLERK_PUBLISHABLE_KEY`

Required for R2 operations:

- `R2_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET_NAME`

Paystack variables are required only for configured payment environments. Settlement remains disabled until written Paystack confirmation and approved financial-policy migrations exist.

## Database migrations

Do not use `pnpm --filter db push` or a force push for production schema changes.

1. Back up PostgreSQL.
2. Run migrations in filename order in a maintenance window.
3. Restore 0001 and 0002 only after validating the target schema and data mappings.
4. Leave `0003_vendor_payout_onboarding.sql` quarantined. It is not executable SQL and must not be replaced by it.
5. Review and approve a separately reviewed 0004 migration before adding financial-policy, refund, dispute, or adjustment tables.
6. Verify schema, constraints, indexes, and application typechecks against staging.
7. Apply the migration manually to production.
8. Run application smoke checks and retention purge in dry-run or approved mode.

## Build and startup

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm --filter @workspace/api-server test
pnpm run build
```

Start the API with `NODE_ENV=production PORT=<port> pnpm --filter @workspace/api-server start`.
Build and serve the frontend output at `artifacts/tablefive/dist/public` from the same origin or behind the approved reverse proxy.

The API readiness endpoint is `GET /api/healthz`. It checks database connectivity. Configure the reverse proxy for database-backed health checks and graceful shutdown.

## Rollback

1. Stop accepting new writes.
2. Roll back application binaries to the previous known-good artifact.
3. Do not automatically reverse database migrations unless the migration is explicitly reversible and tested.
4. Restore from backup only when application rollback cannot preserve data integrity.
5. Preserve audit, payment, and order records during rollback.
6. Re-run health and smoke checks.

## Operational checks

- Verify Clerk domains and proxy configuration.
- Verify R2 bucket privacy and object deletion.
- Verify webhook signature handling in a disposable Paystack sandbox.
- Verify callback HTTPS host allowlisting.
- Verify no live settlement flags are enabled.
- Verify backup restore and document-retention purge.
- Monitor logs for authentication failures, 5xx errors, payment reconciliation states, and stock exceptions.
