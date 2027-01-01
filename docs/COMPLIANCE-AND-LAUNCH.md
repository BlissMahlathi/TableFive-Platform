# TableFive Compliance Checklist & Launch Runbook

> **Important:** Technical safeguards alone do **not** constitute legal compliance. Have South African legal counsel and your payment/hosting providers review these items before public launch.

## 1. Regulatory Checklist (South Africa)

- **POPIA (Protection of Personal Information Act):**
  - Publish a privacy notice detailing what data is collected (account, order, delivery address, vendor verification documents), why, and retention periods.
  - Appoint an Information Officer and establish a data-subject access/deletion request process.
  - Verify automated expiry purge (`pnpm --filter @workspace/api-server run purge-expired-documents`) runs on a schedule.
  - Confirm Cloudflare R2 bucket remains **private** with no public access policies.
- **ECTA (Electronic Communications and Transactions Act):**
  - Display business registration details, contact information, pricing in ZAR (including VAT if applicable), delivery fees, and refund/cancellation policy before checkout confirmation.
- **CPA (Consumer Protection Act):**
  - Ensure vendor descriptions, ingredients, allergens, and promotional pricing rules are clear and accurate.
  - Document dispute resolution and refund timelines.
- **Food Safety & Business Compliance:**
  - Configure required vendor verification document types and retention periods in Admin before accepting live vendor applications.
- **Payments:**
  - Never store raw card details.
  - Verify `PAYSTACK_SECRET_KEY` webhook HMAC-SHA512 signatures in live mode and confirm duplicate webhook idempotency.

## 2. Deployment & Operations Runbook

### Required Environment Variables
- `DATABASE_URL` — PostgreSQL connection string
- `CLERK_PUBLISHABLE_KEY` / `VITE_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`
- `ADMIN_EMAILS` — comma-separated verified emails for first-admin bootstrap
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT` (optional)
- `PAYSTACK_SECRET_KEY` — required before enabling verified live/test payment webhooks

### Pre-Launch Commands
```bash
pnpm install
set -a && . ./.env && set +a && pnpm --filter @workspace/db run push
pnpm run typecheck
pnpm --filter @workspace/api-server run test
pnpm run build
```

Do not use `db push` as a production migration workflow. Use a reviewed, ordered migration plan and restore-tested database backup. See `docs/PRODUCTION-DEPLOYMENT.md`.

### Backups & Recovery
- Enable automated daily PostgreSQL backups in production and test a full restore into a staging database before launch.
- Schedule `pnpm --filter @workspace/api-server run purge-expired-documents` daily (cron/scheduled job).
