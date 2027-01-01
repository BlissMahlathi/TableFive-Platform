-- Additive vendor onboarding workflow. Run after 0001 against a backed-up database.
BEGIN;

DO $$
BEGIN
  CREATE TYPE vendor_setup_status AS ENUM ('not_started', 'in_progress', 'ready_for_activation', 'active');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE vendor_payout_status AS ENUM ('not_started', 'pending_verification', 'verified', 'action_required');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

ALTER TABLE vendor_applications
  ADD COLUMN draft_data jsonb,
  ADD COLUMN owner_name text,
  ADD COLUMN contact_email text,
  ADD COLUMN whatsapp_number text,
  ADD COLUMN physical_address text,
  ADD COLUMN service_area text,
  ADD COLUMN opening_days text[],
  ADD COLUMN delivery_radius_km integer,
  ADD COLUMN terms_accepted_at timestamptz;

ALTER TABLE stores
  ADD COLUMN setup_status vendor_setup_status NOT NULL DEFAULT 'in_progress',
  ADD COLUMN activated_at timestamptz,
  ADD COLUMN owner_name text,
  ADD COLUMN contact_email text,
  ADD COLUMN whatsapp_number text,
  ADD COLUMN physical_address text,
  ADD COLUMN service_area text,
  ADD COLUMN opening_days text[],
  ADD COLUMN delivery_radius_km integer;

-- Existing approved stores were already visible. Preserve that behaviour while
-- requiring the new readiness flow for stores approved after this migration.
UPDATE stores
SET setup_status = 'active', activated_at = COALESCE(activated_at, created_at)
WHERE status IN ('approved', 'suspended');

ALTER TABLE vendor_applications
  ADD CONSTRAINT vendor_applications_radius_check
  CHECK (delivery_radius_km IS NULL OR delivery_radius_km BETWEEN 1 AND 500);

ALTER TABLE stores
  ADD CONSTRAINT stores_radius_check
  CHECK (delivery_radius_km IS NULL OR delivery_radius_km BETWEEN 1 AND 500);

CREATE TABLE vendor_payout_accounts (
  id serial PRIMARY KEY,
  store_id integer NOT NULL UNIQUE REFERENCES stores(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'paystack',
  provider_reference text NOT NULL UNIQUE,
  status vendor_payout_status NOT NULL DEFAULT 'pending_verification',
  account_holder_name text NOT NULL,
  account_holder_verified_at timestamptz,
  review_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX vendor_stores_setup_idx ON stores(setup_status);
CREATE INDEX vendor_payout_accounts_status_idx ON vendor_payout_accounts(status);

COMMIT;
