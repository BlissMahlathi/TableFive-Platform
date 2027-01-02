-- Add versioned store delivery rules and local-time delivery windows.
-- Review against the target schema before applying. This migration is not applied automatically.
BEGIN;

DO $$
BEGIN
  CREATE TYPE store_delivery_rule_status AS ENUM ('active', 'retired');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE store_delivery_rule_versions (
  id serial PRIMARY KEY,
  store_id integer NOT NULL REFERENCES stores(id),
  version integer NOT NULL,
  status store_delivery_rule_status NOT NULL DEFAULT 'active',
  timezone text NOT NULL DEFAULT 'Africa/Johannesburg',
  collection_enabled boolean NOT NULL DEFAULT true,
  delivery_enabled boolean NOT NULL DEFAULT false,
  latitude double precision,
  longitude double precision,
  minimum_order_cents integer NOT NULL DEFAULT 0,
  base_delivery_fee_cents integer NOT NULL DEFAULT 0,
  free_delivery_threshold_cents integer,
  default_radius_meters integer NOT NULL DEFAULT 1000,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_delivery_rule_version_check CHECK (version >= 1),
  CONSTRAINT store_delivery_rule_timezone_check CHECK (timezone = 'Africa/Johannesburg'),
  CONSTRAINT store_delivery_rule_fulfilment_check CHECK (collection_enabled OR delivery_enabled),
  CONSTRAINT store_delivery_rule_coordinates_check CHECK (
    (latitude IS NULL) = (longitude IS NULL)
    AND (NOT delivery_enabled OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
  ),
  CONSTRAINT store_delivery_rule_amounts_check CHECK (
    minimum_order_cents BETWEEN 0 AND 10000000
    AND base_delivery_fee_cents BETWEEN 0 AND 10000000
    AND (free_delivery_threshold_cents IS NULL OR free_delivery_threshold_cents BETWEEN 0 AND 10000000)
  ),
  CONSTRAINT store_delivery_rule_radius_check CHECK (default_radius_meters BETWEEN 100 AND 500000)
);
CREATE UNIQUE INDEX store_delivery_rule_store_version_idx
  ON store_delivery_rule_versions(store_id, version);
CREATE UNIQUE INDEX store_delivery_rule_active_store_idx
  ON store_delivery_rule_versions(store_id) WHERE status = 'active';
CREATE INDEX store_delivery_rule_store_status_idx
  ON store_delivery_rule_versions(store_id, status);

CREATE TABLE store_delivery_windows (
  id serial PRIMARY KEY,
  rule_version_id integer NOT NULL REFERENCES store_delivery_rule_versions(id) ON DELETE CASCADE,
  day_of_week integer NOT NULL,
  start_local_time text NOT NULL,
  end_local_time text NOT NULL,
  delivery_allowed boolean NOT NULL DEFAULT true,
  radius_meters integer,
  delivery_fee_override_cents integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_delivery_window_day_check CHECK (day_of_week BETWEEN 0 AND 6),
  CONSTRAINT store_delivery_window_times_check CHECK (
    start_local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND end_local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND start_local_time <> end_local_time
  ),
  CONSTRAINT store_delivery_window_radius_check CHECK (
    radius_meters IS NULL OR radius_meters BETWEEN 100 AND 500000
  ),
  CONSTRAINT store_delivery_window_fee_check CHECK (
    delivery_fee_override_cents IS NULL OR delivery_fee_override_cents BETWEEN 0 AND 10000000
  )
);
CREATE INDEX store_delivery_windows_rule_day_idx
  ON store_delivery_windows(rule_version_id, day_of_week);
CREATE UNIQUE INDEX store_delivery_windows_id_version_idx
  ON store_delivery_windows(id, rule_version_id);

ALTER TABLE orders
  ADD COLUMN delivery_latitude double precision,
  ADD COLUMN delivery_longitude double precision,
  ADD CONSTRAINT orders_delivery_coordinates_check CHECK (
    (delivery_latitude IS NULL) = (delivery_longitude IS NULL)
    AND (fulfilment_method = 'delivery' OR (delivery_latitude IS NULL AND delivery_longitude IS NULL))
    AND (delivery_latitude IS NULL OR
      (delivery_latitude BETWEEN -90 AND 90 AND delivery_longitude BETWEEN -180 AND 180))
  );

ALTER TABLE order_delivery_allocations
  ADD COLUMN delivery_rule_version_id integer REFERENCES store_delivery_rule_versions(id),
  ADD COLUMN delivery_window_id integer,
  ADD CONSTRAINT order_delivery_rule_snapshot_pair_check CHECK (
    (delivery_rule_version_id IS NULL) = (delivery_window_id IS NULL)
  ),
  ADD CONSTRAINT order_delivery_rule_window_fk
    FOREIGN KEY (delivery_window_id, delivery_rule_version_id)
    REFERENCES store_delivery_windows(id, rule_version_id);

-- Delivery coordinates and rule snapshots are accessed through the authenticated API,
-- not directly through browser-facing Supabase/PostgREST roles.
ALTER TABLE store_delivery_rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_delivery_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_delivery_allocations ENABLE ROW LEVEL SECURITY;

COMMIT;
