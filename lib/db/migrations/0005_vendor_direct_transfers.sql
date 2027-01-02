-- Add a temporary, vendor-confirmed bank-transfer path.
-- This migration is additive and must be reviewed and applied manually.
-- It does not create account rows or change existing store/order records.

ALTER TYPE payment_method ADD VALUE IF NOT EXISTS 'bank_transfer';

DO $$
BEGIN
  CREATE TYPE vendor_direct_transfer_account_status AS ENUM (
    'pending_review', 'approved', 'action_required'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE vendor_bank_account_type AS ENUM ('personal', 'business');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE vendor_order_transfer_status AS ENUM ('pending', 'confirmed', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS vendor_direct_transfer_accounts (
  id serial PRIMARY KEY,
  store_id integer NOT NULL UNIQUE REFERENCES stores(id) ON DELETE CASCADE,
  bank_name text NOT NULL,
  account_holder_name text NOT NULL,
  account_number text NOT NULL,
  account_type vendor_bank_account_type NOT NULL,
  branch_code text,
  status vendor_direct_transfer_account_status NOT NULL DEFAULT 'pending_review',
  review_message text,
  reviewed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vendor_direct_transfer_account_bank_name_check
    CHECK (length(trim(bank_name)) BETWEEN 2 AND 100),
  CONSTRAINT vendor_direct_transfer_account_holder_check
    CHECK (length(trim(account_holder_name)) BETWEEN 2 AND 120),
  CONSTRAINT vendor_direct_transfer_account_number_check
    CHECK (account_number ~ '^[0-9]{6,20}$'),
  CONSTRAINT vendor_direct_transfer_account_branch_check
    CHECK (branch_code IS NULL OR branch_code ~ '^[0-9]{1,8}$'),
  CONSTRAINT vendor_direct_transfer_account_review_check
    CHECK (
      (status = 'pending_review' AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL)
      OR (status IN ('approved', 'action_required')
        AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL)
    )
);
CREATE INDEX IF NOT EXISTS vendor_direct_transfer_accounts_status_idx
  ON vendor_direct_transfer_accounts(status);

CREATE TABLE IF NOT EXISTS vendor_order_transfers (
  id serial PRIMARY KEY,
  checkout_id integer NOT NULL REFERENCES checkouts(id) ON DELETE CASCADE,
  order_id integer NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  store_id integer NOT NULL REFERENCES stores(id),
  account_id integer NOT NULL REFERENCES vendor_direct_transfer_accounts(id) ON DELETE RESTRICT,
  reference text NOT NULL UNIQUE,
  amount_cents integer NOT NULL,
  status vendor_order_transfer_status NOT NULL DEFAULT 'pending',
  confirmed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  cancelled_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  cancellation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vendor_order_transfer_amount_check CHECK (amount_cents > 0),
  CONSTRAINT vendor_order_transfer_state_check CHECK (
    (status = 'pending' AND confirmed_by_user_id IS NULL AND confirmed_at IS NULL
      AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL)
    OR (status = 'confirmed' AND confirmed_by_user_id IS NOT NULL AND confirmed_at IS NOT NULL
      AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL)
    OR (status = 'cancelled' AND confirmed_by_user_id IS NULL AND confirmed_at IS NULL
      AND cancelled_by_user_id IS NOT NULL AND cancelled_at IS NOT NULL
      AND length(trim(cancellation_reason)) BETWEEN 8 AND 500)
  )
);
CREATE INDEX IF NOT EXISTS vendor_order_transfers_checkout_idx
  ON vendor_order_transfers(checkout_id);
CREATE INDEX IF NOT EXISTS vendor_order_transfers_store_status_idx
  ON vendor_order_transfers(store_id, status);

-- Manual vendor delivery can be recorded before a commission policy is agreed.
ALTER TABLE IF EXISTS order_delivery_allocations
  ALTER COLUMN policy_version_id DROP NOT NULL;
