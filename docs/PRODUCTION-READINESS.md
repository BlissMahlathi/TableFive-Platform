# Production readiness follow-up

This checklist tracks work outside the payment/settlement gate. Do not mark an item complete without retaining its test output or operational evidence. Use a disposable test database and a non-production staging environment only.

## Database-backed behavior

- [ ] Provision an isolated PostgreSQL database named for testing (for example, `tablefive_test`) with credentials that cannot access staging or production.
- [ ] Add integration coverage against the application routes and real PostgreSQL transactions for concurrent cancellation, duplicate/delayed payment webhooks, stock restoration, authorization boundaries, and order status transitions.
- [ ] Run those tests repeatedly with concurrent clients; retain the database version, test command, and output.
- [ ] Keep test setup scoped to a unique test schema or disposable database. Do not use `DATABASE_URL` as a test fallback, and do not run migrations or Drizzle push as part of the test suite.

## Browser checks

The Playwright smoke suite in `artifacts/tablefive/tests/e2e` is read-only. It checks API readiness, public search navigation, and viewport overflow on desktop and mobile Chromium.

```bash
TABLEFIVE_E2E_BASE_URL=http://127.0.0.1:5173 pnpm --filter @workspace/tablefive test:e2e
```

For a remote staging target, explicitly set `TABLEFIVE_E2E_ALLOW_REMOTE=1` as well. Never point these tests at production. The API must be running and healthy; install the Playwright Chromium browser once with `pnpm --filter @workspace/tablefive exec playwright install chromium`.

- [ ] Run the browser suite against local or staging and retain the output.
- [ ] Extend the suite with authenticated buyer/vendor workflows only after a dedicated disposable test identity and seeded test data are available. Do not create real orders, payments, vendors, or payouts.

## Schema and staging review

- [ ] Review each proposed migration manually against a current staging schema and representative staging data.
- [ ] Verify constraints, indexes, backfill behavior, lock duration, rollback/forward-recovery steps, and application compatibility before approval.
- [ ] Take and verify a staging backup before applying a migration; record the exact migration checksum and restore point.
- [ ] Keep production migrations manual and separately approved. Never use `drizzle-kit push` or a force push for production.

## Privacy and data lifecycle

- [ ] Inventory personal data by table, storage location, purpose, access role, and retention requirement.
- [ ] Define retention periods with the responsible privacy/legal owner; do not infer them from application defaults.
- [ ] Implement and test account export/deletion workflows, including related orders, vendor documents, logs, backups, and object storage. Preserve records that must be retained for legal, payment, or accounting obligations and document the reason.
- [ ] Verify object deletion, expired-document purging, log redaction, and backup expiry in staging without touching production records.
- [ ] Document a request intake, identity verification, completion, and audit process for privacy requests.

## Deployment and recovery drills

- [ ] Exercise deployment and rollback in staging using the runbook in `PRODUCTION-DEPLOYMENT.md`.
- [ ] Restore a PostgreSQL backup into an isolated environment and verify application-level data integrity.
- [ ] Verify health checks, graceful shutdown, alerts, and log visibility during a controlled staging restart.
- [ ] Record owners, timestamps, evidence, and follow-up actions for each drill.

## Not validated by this checklist

The public browser checks do not prove authenticated marketplace flows, production readiness, payment settlement, refund accounting, migration safety, or privacy compliance. Database-backed concurrency and staging drills remain incomplete until they are executed in the isolated environments above.
