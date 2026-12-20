-- ============================================================================
-- My GeoCenter — PostgreSQL Schema, Constraints, Indexes & Triggers
-- Database: sargbizs_mygeocenter
-- ============================================================================

-- 1. USERS & AUTHENTICATION
CREATE TABLE IF NOT EXISTS users (
  id                  BIGSERIAL PRIMARY KEY,
  uuid                TEXT UNIQUE,
  email               TEXT NOT NULL UNIQUE,
  password_hash       TEXT NOT NULL,
  display_name        TEXT NOT NULL,
  plan_id             TEXT NOT NULL DEFAULT 'free'
                      CHECK (plan_id IN ('free', 'payg', 'basic', 'standard', 'premium')),
  credit_balance      NUMERIC(12, 2) NOT NULL DEFAULT 4.00 CHECK (credit_balance >= 0),
  credits_used_total  NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (credits_used_total >= 0),
  max_credits         NUMERIC(12, 2) NOT NULL DEFAULT 4.00,
  storage_limit_bytes BIGINT NOT NULL DEFAULT 104857600, -- 100 MB default
  storage_used_bytes  BIGINT NOT NULL DEFAULT 0 CHECK (storage_used_bytes >= 0),
  osm_user_id         BIGINT,
  osm_display_name    TEXT,
  organization        TEXT NOT NULL DEFAULT '',
  role_title          TEXT NOT NULL DEFAULT '',
  country             TEXT NOT NULL DEFAULT '',
  phone               TEXT NOT NULL DEFAULT '',
  default_crs         TEXT NOT NULL DEFAULT 'EPSG:4326',
  bio                 TEXT NOT NULL DEFAULT '',
  profile_completed   BOOLEAN NOT NULL DEFAULT FALSE,
  is_admin            BOOLEAN NOT NULL DEFAULT FALSE,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Safe migrations for existing users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS uuid TEXT;
UPDATE users
SET uuid = (
  substr(md5(id::text || email || random()::text), 1, 8) || '-' ||
  substr(md5(id::text || email || 'a'), 1, 4) || '-4' ||
  substr(md5(id::text || email || 'b'), 1, 3) || '-a' ||
  substr(md5(id::text || email || 'c'), 1, 3) || '-' ||
  substr(md5(id::text || email || 'd'), 1, 12)
)
WHERE uuid IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_uuid ON users(uuid);
ALTER TABLE users ADD COLUMN IF NOT EXISTS organization TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS role_title TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS default_crs TEXT NOT NULL DEFAULT 'EPSG:4326';
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_completed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS default_map_lat DOUBLE PRECISION;
ALTER TABLE users ADD COLUMN IF NOT EXISTS default_map_lng DOUBLE PRECISION;
ALTER TABLE users ADD COLUMN IF NOT EXISTS default_map_zoom INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE users ADD COLUMN IF NOT EXISTS delivery_enabled BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE users SET delivery_enabled = TRUE WHERE LOWER(email) = 'asargeant8484@gmail.com';

-- Grant admin access & full quota to asargeant8484@gmail.com
UPDATE users
SET is_admin = TRUE,
    plan_id = 'premium',
    credit_balance = GREATEST(credit_balance, 99999.00),
    max_credits = GREATEST(max_credits, 99999.00),
    storage_limit_bytes = GREATEST(storage_limit_bytes, 107374182400)
WHERE LOWER(email) = 'asargeant8484@gmail.com';

CREATE TABLE IF NOT EXISTS user_sessions (
  token               TEXT PRIMARY KEY,
  user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_address          TEXT,
  user_agent          TEXT,
  expires_at          TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS api_keys (
  id                  BIGSERIAL PRIMARY KEY,
  user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  key_prefix          TEXT NOT NULL,
  key_hash            TEXT NOT NULL UNIQUE,
  last_used_at        TIMESTAMPTZ,
  revoked_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id);

-- 2. UNREGISTERED GUEST 4-CREDIT HARD CAP
CREATE TABLE IF NOT EXISTS guest_credits (
  guest_key           TEXT PRIMARY KEY,
  balance             NUMERIC(6, 2) NOT NULL DEFAULT 4.00 CHECK (balance >= 0 AND balance <= 4.00),
  used_total          NUMERIC(6, 2) NOT NULL DEFAULT 0.00 CHECK (used_total >= 0 AND used_total <= 4.00),
  history             JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. CREDIT LEDGER (ATOMICALLY UPDATED BY TRIGGER)
CREATE TABLE IF NOT EXISTS credit_transactions (
  id                  BIGSERIAL PRIMARY KEY,
  user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tx_type             TEXT NOT NULL CHECK (tx_type IN ('spend', 'purchase', 'subscription_grant', 'refund', 'bonus')),
  amount              NUMERIC(12, 2) NOT NULL, -- negative for spend, positive for top-up
  balance_after       NUMERIC(12, 2) NOT NULL DEFAULT 0,
  action              TEXT NOT NULL,
  reference_id        TEXT,
  metadata            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_credit_tx_user_created ON credit_transactions(user_id, created_at DESC);

-- 4. PAYMENTS & SUBSCRIPTIONS
CREATE TABLE IF NOT EXISTS payments (
  id                  BIGSERIAL PRIMARY KEY,
  user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider            TEXT NOT NULL DEFAULT 'stripe',
  provider_payment_id TEXT UNIQUE,
  plan_id             TEXT NOT NULL CHECK (plan_id IN ('payg', 'basic', 'standard', 'premium')),
  amount_cents        INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency            TEXT NOT NULL DEFAULT 'USD',
  credits_granted     NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (credits_granted >= 0),
  status              TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'succeeded', 'failed', 'refunded')),
  credits_applied     BOOLEAN NOT NULL DEFAULT FALSE,
  metadata            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_user_id ON payments(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS subscriptions (
  id                      BIGSERIAL PRIMARY KEY,
  user_id                 BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  provider                TEXT NOT NULL DEFAULT 'stripe',
  provider_sub_id         TEXT UNIQUE,
  plan_id                 TEXT NOT NULL CHECK (plan_id IN ('basic', 'standard', 'premium')),
  status                  TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'past_due', 'canceled', 'trialing')),
  monthly_credits         NUMERIC(12, 2) NOT NULL,
  current_period_start    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end      TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. GEO DATA STORAGE (DATASETS, SAVED MAPS & CONVERSION JOBS)
CREATE TABLE IF NOT EXISTS geo_datasets (
  id                  TEXT PRIMARY KEY,
  user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  source_format       TEXT NOT NULL,
  data_type           TEXT NOT NULL CHECK (data_type IN ('vector', 'raster', 'vector+raster')),
  detected_crs        TEXT NOT NULL DEFAULT 'EPSG:4326',
  feature_count       INTEGER NOT NULL DEFAULT 0,
  size_bytes          BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  geometry_types      TEXT[] NOT NULL DEFAULT '{}',
  columns             TEXT[] NOT NULL DEFAULT '{}',
  bbox                DOUBLE PRECISION[],
  geojson             JSONB,
  raster_meta         JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_geo_datasets_user ON geo_datasets(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS saved_maps (
  id                  TEXT PRIMARY KEY,
  user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title               TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  tags                TEXT[] NOT NULL DEFAULT '{}',
  basemap             TEXT NOT NULL DEFAULT 'osm',
  view_state          JSONB NOT NULL DEFAULT '{"lat":49.5,"lng":11.5,"zoom":5}'::jsonb,
  datasets            JSONB NOT NULL DEFAULT '[]'::jsonb,
  overlays            JSONB NOT NULL DEFAULT '[]'::jsonb,
  drawn_features      JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_saved_maps_user ON saved_maps(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS conversion_jobs (
  id                  BIGSERIAL PRIMARY KEY,
  user_id             BIGINT REFERENCES users(id) ON DELETE SET NULL,
  guest_key           TEXT,
  dataset_name        TEXT NOT NULL,
  source_format       TEXT NOT NULL,
  target_format       TEXT NOT NULL,
  source_crs          TEXT NOT NULL DEFAULT 'EPSG:4326',
  target_crs          TEXT NOT NULL DEFAULT 'EPSG:4326',
  feature_count       INTEGER NOT NULL DEFAULT 0,
  size_bytes          BIGINT NOT NULL DEFAULT 0,
  credit_cost         NUMERIC(10, 2) NOT NULL DEFAULT 0,
  status              TEXT NOT NULL DEFAULT 'completed'
                      CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_conversion_jobs_user ON conversion_jobs(user_id, created_at DESC);

-- ============================================================================
-- TRIGGERS & FUNCTIONS
-- ============================================================================

-- Trigger A: Automatically keep updated_at fresh on every UPDATE
CREATE OR REPLACE FUNCTION fn_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

DROP TRIGGER IF EXISTS trg_guest_credits_updated_at ON guest_credits;
CREATE TRIGGER trg_guest_credits_updated_at BEFORE UPDATE ON guest_credits
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

DROP TRIGGER IF EXISTS trg_payments_updated_at ON payments;
CREATE TRIGGER trg_payments_updated_at BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

DROP TRIGGER IF EXISTS trg_subscriptions_updated_at ON subscriptions;
CREATE TRIGGER trg_subscriptions_updated_at BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

DROP TRIGGER IF EXISTS trg_geo_datasets_updated_at ON geo_datasets;
CREATE TRIGGER trg_geo_datasets_updated_at BEFORE UPDATE ON geo_datasets
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

DROP TRIGGER IF EXISTS trg_saved_maps_updated_at ON saved_maps;
CREATE TRIGGER trg_saved_maps_updated_at BEFORE UPDATE ON saved_maps
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- Trigger B: Atomically validate & update users.credit_balance on every credit_transactions INSERT
CREATE OR REPLACE FUNCTION fn_apply_credit_transaction()
RETURNS TRIGGER AS $$
DECLARE
  v_current_balance NUMERIC(12, 2);
  v_new_balance     NUMERIC(12, 2);
BEGIN
  SELECT credit_balance INTO v_current_balance
  FROM users
  WHERE id = NEW.user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User % not found for credit transaction', NEW.user_id;
  END IF;

  v_new_balance := ROUND((v_current_balance + NEW.amount)::numeric, 2);
  IF v_new_balance < 0 THEN
    RAISE EXCEPTION 'INSUFFICIENT_CREDITS: balance % cannot cover %', v_current_balance, NEW.amount;
  END IF;

  UPDATE users
  SET credit_balance = v_new_balance,
      credits_used_total = CASE
        WHEN NEW.amount < 0 THEN ROUND((credits_used_total + ABS(NEW.amount))::numeric, 2)
        ELSE credits_used_total
      END,
      max_credits = GREATEST(max_credits, v_new_balance)
  WHERE id = NEW.user_id;

  NEW.balance_after := v_new_balance;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_credit_transactions_apply ON credit_transactions;
CREATE TRIGGER trg_credit_transactions_apply
  BEFORE INSERT ON credit_transactions
  FOR EACH ROW EXECUTE FUNCTION fn_apply_credit_transaction();

-- Trigger C: Automatically grant credits & upgrade user plan when a payment succeeds
CREATE OR REPLACE FUNCTION fn_apply_payment_credits()
RETURNS TRIGGER AS $$
DECLARE
  v_storage_limit BIGINT;
BEGIN
  IF NEW.status = 'succeeded' AND NEW.credits_applied = FALSE AND NEW.credits_granted > 0 THEN
    v_storage_limit := CASE NEW.plan_id
      WHEN 'basic'    THEN 2147483648   -- 2 GB
      WHEN 'standard' THEN 16106127360  -- 15 GB
      WHEN 'premium'  THEN 80530636800  -- 75 GB
      ELSE 536870912                    -- 512 MB for PAYG
    END;

    UPDATE users
    SET plan_id = NEW.plan_id,
        storage_limit_bytes = GREATEST(storage_limit_bytes, v_storage_limit)
    WHERE id = NEW.user_id;

    INSERT INTO credit_transactions (user_id, tx_type, amount, action, reference_id, metadata)
    VALUES (
      NEW.user_id,
      CASE WHEN NEW.plan_id = 'payg' THEN 'purchase' ELSE 'subscription_grant' END,
      NEW.credits_granted,
      'Payment succeeded (' || NEW.plan_id || ')',
      COALESCE(NEW.provider_payment_id, NEW.id::text),
      jsonb_build_object('payment_id', NEW.id, 'amount_cents', NEW.amount_cents, 'currency', NEW.currency)
    );

    UPDATE payments SET credits_applied = TRUE WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_payments_apply_credits ON payments;
CREATE TRIGGER trg_payments_apply_credits
  AFTER INSERT OR UPDATE OF status ON payments
  FOR EACH ROW EXECUTE FUNCTION fn_apply_payment_credits();

-- Trigger D: Automatically maintain users.storage_used_bytes when geo_datasets are inserted/deleted/updated
CREATE OR REPLACE FUNCTION fn_sync_user_storage()
RETURNS TRIGGER AS $$
DECLARE
  v_uid BIGINT;
BEGIN
  v_uid := COALESCE(NEW.user_id, OLD.user_id);
  UPDATE users
  SET storage_used_bytes = COALESCE(
    (SELECT SUM(size_bytes) FROM geo_datasets WHERE user_id = v_uid),
    0
  )
  WHERE id = v_uid;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_geo_datasets_storage ON geo_datasets;
CREATE TRIGGER trg_geo_datasets_storage
  AFTER INSERT OR UPDATE OF size_bytes OR DELETE ON geo_datasets
  FOR EACH ROW EXECUTE FUNCTION fn_sync_user_storage();

-- 11. LIVE GPS FIELD TRACKING & APPROVED ACCOUNT LOCATION/TRAIL SHARING
CREATE TABLE IF NOT EXISTS live_field_tracks (
  user_id             BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  is_live             BOOLEAN NOT NULL DEFAULT FALSE,
  share_with_approved BOOLEAN NOT NULL DEFAULT TRUE,
  lat                 DOUBLE PRECISION,
  lng                 DOUBLE PRECISION,
  speed_kmh           DOUBLE PRECISION DEFAULT 0,
  speed_limit_kmh     INTEGER,
  heading_deg         INTEGER,
  compass             TEXT NOT NULL DEFAULT '',
  lsd                 TEXT NOT NULL DEFAULT '',
  road_name           TEXT NOT NULL DEFAULT '',
  trail_points        JSONB NOT NULL DEFAULT '[]'::jsonb,
  pins                JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
