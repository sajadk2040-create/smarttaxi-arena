-- M2 regions: regions and versioned boundaries (PostGIS).
-- Database-level guarantees replace the legacy sheet logic:
--   * a boundary geometry must be valid (ST_IsValid)
--   * a region can never have two ACTIVE boundaries whose effective periods overlap
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE regions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_]{2,40}$'),
  name          text NOT NULL,
  description   text,
  display_color text NOT NULL DEFAULT '#2563EB' CHECK (display_color ~ '^#[0-9A-Fa-f]{6}$'),
  status        text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER regions_updated_at BEFORE UPDATE ON regions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE region_boundaries (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id      uuid NOT NULL REFERENCES regions(id),
  name           text NOT NULL,
  version        integer NOT NULL,
  status         text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'ARCHIVED')),
  geom           geometry(MultiPolygon, 4326) NOT NULL,
  geometry_hash  text NOT NULL,
  effective_from timestamptz,
  effective_to   timestamptz,
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (region_id, version),
  CONSTRAINT boundary_geom_valid CHECK (ST_IsValid(geom)),
  CONSTRAINT boundary_active_has_start CHECK (status <> 'ACTIVE' OR effective_from IS NOT NULL),
  CONSTRAINT boundary_dates_order CHECK (
    effective_to IS NULL OR (effective_from IS NOT NULL AND effective_to > effective_from)
  ),
  CONSTRAINT boundary_no_active_overlap EXCLUDE USING gist (
    region_id WITH =,
    tstzrange(effective_from, effective_to) WITH &&
  ) WHERE (status = 'ACTIVE')
);
CREATE INDEX region_boundaries_geom_idx ON region_boundaries USING gist (geom);
CREATE TRIGGER region_boundaries_updated_at BEFORE UPDATE ON region_boundaries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
