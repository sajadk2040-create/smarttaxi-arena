-- M1 drivers and vehicles.
-- Rules enforced by the database:
--   * one driver profile per user
--   * a driver belongs to at most one region (region_id NULL = free city driver)
--   * a driver has at most one ACTIVE (in-use) vehicle at any time
--   * a plate is unique among non-archived vehicles
CREATE TABLE drivers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL UNIQUE REFERENCES users(id),
  region_id         uuid REFERENCES regions(id),
  status            text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  license_number    text NOT NULL,
  license_expires_on date NOT NULL,
  reject_reason     text,
  reviewed_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX drivers_region_idx ON drivers (region_id);
CREATE INDEX drivers_status_idx ON drivers (status);
CREATE TRIGGER drivers_updated_at BEFORE UPDATE ON drivers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE vehicles (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id            uuid NOT NULL REFERENCES drivers(id),
  plate                text NOT NULL CHECK (length(plate) BETWEEN 4 AND 20),
  brand                text NOT NULL,
  model                text NOT NULL,
  color                text,
  year                 integer CHECK (year BETWEEN 1980 AND 2100),
  card_expires_on      date NOT NULL,
  insurance_expires_on date NOT NULL,
  status               text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
  is_active            boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vehicle_active_not_archived CHECK (NOT is_active OR status = 'ACTIVE')
);
CREATE INDEX vehicles_driver_idx ON vehicles (driver_id);
CREATE UNIQUE INDEX vehicles_one_active_per_driver ON vehicles (driver_id) WHERE is_active;
CREATE UNIQUE INDEX vehicles_plate_unique ON vehicles (plate) WHERE status = 'ACTIVE';
CREATE TRIGGER vehicles_updated_at BEFORE UPDATE ON vehicles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
