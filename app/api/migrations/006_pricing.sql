-- Regional pricing policies. A policy is effective for [effective_from, effective_to);
-- the database refuses overlapping periods inside one region, so exactly one policy applies at any moment.
CREATE TABLE pricing_policies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id          uuid NOT NULL REFERENCES regions(id),
  name               text NOT NULL,
  version            integer NOT NULL,
  base_fare          integer NOT NULL CHECK (base_fare >= 0),
  per_km             integer NOT NULL CHECK (per_km >= 0),
  per_minute         integer NOT NULL CHECK (per_minute >= 0),
  minimum_fare       integer NOT NULL CHECK (minimum_fare >= 0),
  stop_fee           integer NOT NULL CHECK (stop_fee >= 0),
  rounding_unit      integer NOT NULL DEFAULT 1000 CHECK (rounding_unit > 0),
  discount_enabled   boolean NOT NULL DEFAULT true,
  vehicle_multipliers jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(vehicle_multipliers) = 'object'),
  effective_from     timestamptz NOT NULL,
  effective_to       timestamptz,
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (region_id, version),
  CONSTRAINT pricing_dates_order CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT pricing_no_overlap EXCLUDE USING gist (region_id WITH =, tstzrange(effective_from, effective_to) WITH &&)
);
CREATE INDEX pricing_region_idx ON pricing_policies (region_id, effective_from DESC);
CREATE TRIGGER pricing_policies_updated_at BEFORE UPDATE ON pricing_policies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO permissions (code, name, module, description) VALUES
  ('pricing.view', 'مشاهده سیاست قیمت‌گذاری', 'pricing', ''),
  ('pricing.manage', 'مدیریت سیاست قیمت‌گذاری', 'pricing', '');

-- SUPER_ADMIN holds every permission; region managers may view their own region's policies (scope enforced in the API).
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.code = 'SUPER_ADMIN' AND p.code IN ('pricing.view', 'pricing.manage')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.code = 'REGION_MANAGER' AND p.code = 'pricing.view'
ON CONFLICT DO NOTHING;
