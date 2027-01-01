-- Post-approval vendor banking and payout onboarding with Paystack subaccounts.
-- Raw bank account numbers are never stored; Paystack holds them. Run after
-- 0002 against a backed-up database.
BEGIN;

DO $$
BEGIN
  CREATE TYPE vendor_onboarding_status AS ENUM (
    'pending',
    'approved',
    'payout_setup',
    'verification_pending',
    'active'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

ALTER TABLE stores
  ADD COLUMN onboarding_status vendor_onboarding_status NOT NULL DEFAULT 'pending',
  ADD COLUMN subaccount_code text,
  ADD COLUMN payout_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN payout_verification_status text,
  ADD COLUMN commission_rate numeric(5,2) NOT NULL DEFAULT 10;

-- Stores that already went live before this migration keep selling. They are
-- treated as active and payout-verified so the new rules never disable them.
UPDATE stores
SET onboarding_status = 'active',
    payout_verified = true,
    payout_verification_status = 'legacy_active'
WHERE setup_status = 'active';

-- Approved stores that were still being set up move to the new post-approval
-- state so their vendors see the payout setup stage.
UPDATE stores
SET onboarding_status = CASE
  WHEN setup_status = 'ready_for_activation' THEN 'verification_pending'::vendor_onboarding_status
  ELSE 'approved'::vendor_onboarding_status
END
WHERE setup_status <> 'active'
  AND status = 'approved';

CREATE UNIQUE INDEX stores_subaccount_code_unique
  ON stores(subaccount_code)
  WHERE subaccount_code IS NOT NULL;

CREATE INDEX vendor_stores_onboarding_idx ON stores(onboarding_status);

ALTER TABLE stores
  ADD CONSTRAINT stores_commission_rate_check
  CHECK (commission_rate >= 0 AND commission_rate <= 100);

-- Allow the normal forward sequence plus deliberate resets when a vendor
-- changes bank details (payout verification must be re-run).
CREATE OR REPLACE FUNCTION enforce_vendor_onboarding_transition()
RETURNS trigger AS $$
BEGIN
  IF NEW.onboarding_status = OLD.onboarding_status THEN
    RETURN NEW;
  END IF;
  IF (OLD.onboarding_status, NEW.onboarding_status) IN (
    ('pending', 'approved'),
    ('approved', 'payout_setup'),
    ('payout_setup', 'verification_pending'),
    ('verification_pending', 'active'),
    -- Bank details changed or verification failed: re-submit/re-verify.
    ('verification_pending', 'payout_setup'),
    ('active', 'payout_setup'),
    ('active', 'verification_pending')
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid vendor onboarding transition: % -> %', OLD.onboarding_status, NEW.onboarding_status;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS vendor_onboarding_transition_guard ON stores;
CREATE TRIGGER vendor_onboarding_transition_guard
  BEFORE UPDATE OF onboarding_status ON stores
  FOR EACH ROW
  EXECUTE FUNCTION enforce_vendor_onboarding_transition();

COMMIT;
