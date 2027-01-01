-- Additive financial policy, delivery allocation, refund and adjustment records.
-- Review against every target schema before applying. Never run automatically.
BEGIN;

DO $$
BEGIN
  CREATE TYPE financial_policy_status AS ENUM ('draft', 'active', 'retired');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE delivery_responsible_party AS ENUM ('vendor', 'delivery_partner', 'platform');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE delivery_partner_status AS ENUM ('active', 'inactive');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE refund_case_status AS ENUM (
    'submitted', 'awaiting_vendor', 'under_review', 'approved', 'rejected',
    'refund_pending', 'refunded', 'escalated', 'closed'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE refund_responsibility AS ENUM (
    'vendor', 'platform', 'delivery_partner', 'customer', 'unresolved'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE refund_transaction_status AS ENUM (
    'pending', 'succeeded', 'failed', 'needs_reconciliation'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE financial_adjustment_type AS ENUM (
    'commission_reversal', 'vendor_liability', 'platform_loss',
    'delivery_partner_liability', 'customer_liability', 'processor_fee', 'recovery'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE financial_policy_versions (
  id serial PRIMARY KEY,
  status financial_policy_status NOT NULL DEFAULT 'draft',
  commission_rate_bps integer,
  change_reason text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  effective_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT financial_policy_commission_bps_check
    CHECK (commission_rate_bps IS NULL OR commission_rate_bps BETWEEN 0 AND 10000),
  CONSTRAINT financial_policy_active_approval_check
    CHECK (status <> 'active' OR (
      commission_rate_bps IS NOT NULL
      AND approved_by IS NOT NULL
      AND approved_at IS NOT NULL
      AND effective_at IS NOT NULL
    ))
);

CREATE UNIQUE INDEX financial_policy_single_active_idx
  ON financial_policy_versions(status)
  WHERE status = 'active';

-- The connected payout table has only its canonical ID/provider/reference/status
-- columns. Add the workflow metadata expected by the application without
-- inferring any verification state or fabricating rows for existing stores.
ALTER TABLE vendor_payout_accounts
  ADD COLUMN IF NOT EXISTS account_holder_name text,
  ADD COLUMN IF NOT EXISTS account_holder_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_message text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS vendor_payout_accounts_status_idx
  ON vendor_payout_accounts(status);

-- Existing checkouts and orders keep their original values. New checkout
-- snapshots retain the policy and rates used to calculate their split.
ALTER TABLE checkouts
  ADD COLUMN financial_policy_version_id integer
  REFERENCES financial_policy_versions(id);

ALTER TABLE orders
  ADD COLUMN commission_rate_bps integer,
  ADD COLUMN commission_cents integer,
  ADD CONSTRAINT orders_commission_snapshot_check
    CHECK (
      (commission_rate_bps IS NULL AND commission_cents IS NULL)
      OR (
        commission_rate_bps BETWEEN 0 AND 10000
        AND commission_cents BETWEEN 0 AND subtotal_cents
      )
    );

CREATE TABLE vendor_commission_overrides (
  id serial PRIMARY KEY,
  policy_version_id integer NOT NULL REFERENCES financial_policy_versions(id),
  store_id integer NOT NULL REFERENCES stores(id),
  commission_rate_bps integer NOT NULL,
  agreement_reference text NOT NULL,
  approved_by uuid REFERENCES users(id),
  effective_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vendor_commission_override_policy_store_idx
    UNIQUE (policy_version_id, store_id),
  CONSTRAINT vendor_commission_override_bps_check
    CHECK (commission_rate_bps BETWEEN 0 AND 10000)
);

CREATE TABLE delivery_partners (
  id serial PRIMARY KEY,
  name text NOT NULL,
  status delivery_partner_status NOT NULL DEFAULT 'active',
  settlement_recipient_reference text,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_partners_status_idx ON delivery_partners(status);

CREATE TABLE store_delivery_policies (
  id serial PRIMARY KEY,
  store_id integer NOT NULL UNIQUE REFERENCES stores(id),
  responsible_party delivery_responsible_party NOT NULL,
  delivery_partner_id integer REFERENCES delivery_partners(id),
  coordination_fee_cents integer,
  effective_at timestamptz NOT NULL,
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_delivery_policy_partner_check
    CHECK ((responsible_party = 'delivery_partner') = (delivery_partner_id IS NOT NULL)),
  CONSTRAINT store_delivery_policy_coordination_fee_check
    CHECK (coordination_fee_cents IS NULL OR coordination_fee_cents >= 0)
);

CREATE TABLE order_delivery_allocations (
  id serial PRIMARY KEY,
  order_id integer NOT NULL UNIQUE REFERENCES orders(id),
  policy_version_id integer NOT NULL REFERENCES financial_policy_versions(id),
  responsible_party delivery_responsible_party NOT NULL,
  delivery_partner_id integer REFERENCES delivery_partners(id),
  delivery_fee_cents integer NOT NULL,
  coordination_fee_cents integer NOT NULL DEFAULT 0,
  recipient_amount_cents integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_delivery_allocation_partner_check
    CHECK ((responsible_party = 'delivery_partner') = (delivery_partner_id IS NOT NULL)),
  CONSTRAINT order_delivery_allocation_amounts_check
    CHECK (
      delivery_fee_cents >= 0
      AND coordination_fee_cents >= 0
      AND coordination_fee_cents <= delivery_fee_cents
      AND recipient_amount_cents = delivery_fee_cents - coordination_fee_cents
    )
);

CREATE TABLE refund_cases (
  id serial PRIMARY KEY,
  reference text NOT NULL UNIQUE,
  order_id integer NOT NULL REFERENCES orders(id),
  customer_user_id uuid NOT NULL REFERENCES users(id),
  reason_code text NOT NULL,
  description text NOT NULL,
  requested_amount_cents integer NOT NULL,
  approved_amount_cents integer,
  status refund_case_status NOT NULL DEFAULT 'submitted',
  responsibility refund_responsibility NOT NULL DEFAULT 'unresolved',
  decision_note text,
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT refund_cases_amounts_check
    CHECK (requested_amount_cents > 0 AND (approved_amount_cents IS NULL OR approved_amount_cents >= 0)),
  CONSTRAINT refund_cases_decision_check
    CHECK (status NOT IN ('approved', 'rejected', 'refund_pending', 'refunded', 'closed')
      OR (decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX refund_cases_order_idx ON refund_cases(order_id);
CREATE INDEX refund_cases_customer_idx ON refund_cases(customer_user_id, created_at);
CREATE INDEX refund_cases_status_idx ON refund_cases(status, created_at);

CREATE TABLE refund_case_messages (
  id serial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES refund_cases(id),
  author_user_id uuid NOT NULL REFERENCES users(id),
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refund_case_messages_case_idx ON refund_case_messages(case_id, created_at);

CREATE TABLE refund_case_evidence (
  id serial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES refund_cases(id),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  object_key text NOT NULL UNIQUE,
  file_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT refund_case_evidence_size_check CHECK (size_bytes BETWEEN 1 AND 10485760)
);
CREATE INDEX refund_case_evidence_case_idx ON refund_case_evidence(case_id, created_at);

CREATE TABLE refund_case_events (
  id serial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES refund_cases(id),
  actor_user_id uuid REFERENCES users(id),
  event_type text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refund_case_events_case_idx ON refund_case_events(case_id, created_at);

CREATE TABLE refund_transactions (
  id serial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES refund_cases(id),
  payment_id integer NOT NULL REFERENCES payments(id),
  provider text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  provider_reference text UNIQUE,
  provider_event_hash text UNIQUE,
  amount_cents integer NOT NULL,
  status refund_transaction_status NOT NULL DEFAULT 'pending',
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT refund_transactions_amount_check CHECK (amount_cents > 0)
);
CREATE UNIQUE INDEX refund_transactions_case_unique_idx ON refund_transactions(case_id);
CREATE INDEX refund_transactions_payment_idx ON refund_transactions(payment_id, status);

CREATE TABLE financial_adjustments (
  id serial PRIMARY KEY,
  case_id integer NOT NULL REFERENCES refund_cases(id),
  order_id integer NOT NULL REFERENCES orders(id),
  payment_id integer NOT NULL REFERENCES payments(id),
  store_id integer REFERENCES stores(id),
  delivery_partner_id integer REFERENCES delivery_partners(id),
  refund_transaction_id integer NOT NULL REFERENCES refund_transactions(id),
  adjustment_type financial_adjustment_type NOT NULL,
  amount_cents integer NOT NULL,
  reason text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  actor_user_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT financial_adjustments_amount_check CHECK (amount_cents > 0)
);
CREATE INDEX financial_adjustments_case_idx ON financial_adjustments(case_id, created_at);

CREATE FUNCTION reject_financial_ledger_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Financial audit records are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER refund_case_events_append_only
  BEFORE UPDATE OR DELETE ON refund_case_events
  FOR EACH ROW EXECUTE FUNCTION reject_financial_ledger_mutation();
CREATE TRIGGER financial_adjustments_append_only
  BEFORE UPDATE OR DELETE ON financial_adjustments
  FOR EACH ROW EXECUTE FUNCTION reject_financial_ledger_mutation();

CREATE FUNCTION protect_published_financial_policy()
RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'draft'
    AND (NEW.commission_rate_bps IS DISTINCT FROM OLD.commission_rate_bps
      OR NEW.change_reason IS DISTINCT FROM OLD.change_reason
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
      OR NEW.effective_at IS DISTINCT FROM OLD.effective_at
      OR NEW.approved_at IS DISTINCT FROM OLD.approved_at) THEN
    RAISE EXCEPTION 'Published financial policy values are immutable';
  END IF;
  IF OLD.status <> 'draft' AND NEW.status NOT IN (OLD.status, 'retired') THEN
    RAISE EXCEPTION 'Invalid published financial policy transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER financial_policy_version_immutable
  BEFORE UPDATE ON financial_policy_versions
  FOR EACH ROW EXECUTE FUNCTION protect_published_financial_policy();

CREATE FUNCTION protect_published_vendor_commission_override()
RETURNS trigger AS $$
DECLARE
  old_version_status financial_policy_status;
  new_version_status financial_policy_status;
BEGIN
  SELECT status INTO old_version_status
    FROM financial_policy_versions
    WHERE id = OLD.policy_version_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT status INTO new_version_status
      FROM financial_policy_versions
      WHERE id = NEW.policy_version_id;
  ELSE
    new_version_status := old_version_status;
  END IF;
  IF old_version_status IS DISTINCT FROM 'draft'
    OR new_version_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Published vendor commission overrides are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER vendor_commission_override_immutable
  BEFORE UPDATE OR DELETE ON vendor_commission_overrides
  FOR EACH ROW EXECUTE FUNCTION protect_published_vendor_commission_override();

CREATE FUNCTION protect_checkout_financial_snapshot()
RETURNS trigger AS $$
BEGIN
  IF OLD.financial_policy_version_id IS NOT NULL
    AND NEW.financial_policy_version_id IS DISTINCT FROM OLD.financial_policy_version_id THEN
    RAISE EXCEPTION 'Checkout financial policy snapshots are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER checkout_financial_snapshot_immutable
  BEFORE UPDATE ON checkouts
  FOR EACH ROW EXECUTE FUNCTION protect_checkout_financial_snapshot();

CREATE FUNCTION protect_order_commission_snapshot()
RETURNS trigger AS $$
BEGIN
  IF OLD.commission_rate_bps IS NOT NULL
    AND (
      NEW.commission_rate_bps IS DISTINCT FROM OLD.commission_rate_bps
      OR NEW.commission_cents IS DISTINCT FROM OLD.commission_cents
    ) THEN
    RAISE EXCEPTION 'Order commission snapshots are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER order_commission_snapshot_immutable
  BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION protect_order_commission_snapshot();

CREATE FUNCTION protect_order_delivery_allocation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Order delivery allocations are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER order_delivery_allocation_immutable
  BEFORE UPDATE OR DELETE ON order_delivery_allocations
  FOR EACH ROW EXECUTE FUNCTION protect_order_delivery_allocation();

COMMIT;
