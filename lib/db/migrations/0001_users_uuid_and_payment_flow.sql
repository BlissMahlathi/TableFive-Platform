-- Run once against a backed-up development database.
-- The application does not execute this migration automatically.
BEGIN;

DO $$
BEGIN
  CREATE TYPE payment_method AS ENUM ('online', 'pay_on_delivery');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TEMP TABLE users_uuid_map (
  old_id integer PRIMARY KEY,
  new_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
) ON COMMIT DROP;

INSERT INTO users_uuid_map (old_id)
SELECT id FROM users;

CREATE TEMP TABLE users_fk_constraints (
  table_name text NOT NULL,
  constraint_name name NOT NULL,
  definition text NOT NULL
) ON COMMIT DROP;

INSERT INTO users_fk_constraints (table_name, constraint_name, definition)
SELECT
  con.conrelid::regclass::text,
  con.conname,
  pg_get_constraintdef(con.oid)
FROM pg_constraint con
WHERE con.contype = 'f'
  AND con.confrelid = 'users'::regclass;

CREATE TEMP TABLE users_pk_constraint (constraint_name name NOT NULL) ON COMMIT DROP;

INSERT INTO users_pk_constraint (constraint_name)
SELECT conname
FROM pg_constraint
WHERE conrelid = 'users'::regclass
  AND contype = 'p';

-- Remove dependencies before changing the users primary key type. Definitions
-- are retained above so every foreign key can be restored after conversion.
DO $$
DECLARE
  dependency record;
BEGIN
  FOR dependency IN
    SELECT table_name, constraint_name
    FROM users_fk_constraints
  LOOP
    EXECUTE format(
      'ALTER TABLE %s DROP CONSTRAINT %I',
      dependency.table_name,
      dependency.constraint_name
    );
  END LOOP;

  FOR dependency IN
    SELECT constraint_name FROM users_pk_constraint
  LOOP
    EXECUTE format(
      'ALTER TABLE users DROP CONSTRAINT %I',
      dependency.constraint_name
    );
  END LOOP;
END
$$;

ALTER TABLE users RENAME COLUMN id TO legacy_id;
ALTER TABLE users ADD COLUMN id uuid;

UPDATE users AS u
SET id = m.new_id
FROM users_uuid_map AS m
WHERE m.old_id = u.legacy_id;

ALTER TABLE users ALTER COLUMN id SET NOT NULL;
ALTER TABLE users ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE users DROP COLUMN legacy_id;

DO $$
DECLARE
  primary_key_name name;
BEGIN
  SELECT constraint_name INTO primary_key_name FROM users_pk_constraint;
  IF primary_key_name IS NULL THEN
    primary_key_name := 'users_pkey';
  END IF;
  EXECUTE format(
    'ALTER TABLE users ADD CONSTRAINT %I PRIMARY KEY (id)',
    primary_key_name
  );
END
$$;

-- PostgreSQL does not allow a subquery directly in a USING expression.
-- A temporary SQL function keeps the mapping lookup inside the expression.
CREATE FUNCTION pg_temp.users_uuid_map_id(old_id integer)
RETURNS uuid
LANGUAGE sql
AS 'SELECT new_id FROM users_uuid_map WHERE old_id = $1';

-- Convert every known user foreign key using the same old-ID mapping.
ALTER TABLE stores
  ALTER COLUMN owner_user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(owner_user_id);

ALTER TABLE vendor_applications
  ALTER COLUMN user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(user_id);

ALTER TABLE vendor_application_documents
  ALTER COLUMN reviewer_user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(reviewer_user_id);

ALTER TABLE carts
  ALTER COLUMN user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(user_id);

ALTER TABLE checkouts
  ALTER COLUMN customer_user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(customer_user_id);

ALTER TABLE orders
  ALTER COLUMN customer_user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(customer_user_id);

ALTER TABLE order_status_history
  ALTER COLUMN actor_user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(actor_user_id);

ALTER TABLE audit_logs
  ALTER COLUMN actor_user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(actor_user_id);

ALTER TABLE reviews
  ALTER COLUMN customer_user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(customer_user_id);

ALTER TABLE notifications
  ALTER COLUMN user_id TYPE uuid
  USING pg_temp.users_uuid_map_id(user_id);

-- Restore constraints with their original names and delete actions.
DO $$
DECLARE
  dependency record;
BEGIN
  FOR dependency IN
    SELECT table_name, constraint_name, definition
    FROM users_fk_constraints
  LOOP
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I %s',
      dependency.table_name,
      dependency.constraint_name,
      dependency.definition
    );
  END LOOP;
END
$$;

ALTER TABLE checkouts
  ADD COLUMN payment_method payment_method NOT NULL DEFAULT 'online';

ALTER TABLE orders
  ADD COLUMN payment_method payment_method NOT NULL DEFAULT 'online',
  ADD COLUMN batch_wave text,
  ADD COLUMN pickup_pin text,
  ADD COLUMN runner_name text,
  ADD COLUMN runner_phone text;

ALTER TABLE cart_items
  ADD COLUMN checkout_id integer,
  ADD CONSTRAINT cart_items_checkout_id_fkey
    FOREIGN KEY (checkout_id) REFERENCES checkouts(id) ON DELETE SET NULL;

COMMIT;
