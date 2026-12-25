-- s048: automatic dispatch may offer a delivery to a driver who already carries deliveries (a batch), if the region allows it,
-- and a manager may be asked to approve each such offer first.
ALTER TABLE regions
  ADD COLUMN auto_batch          boolean NOT NULL DEFAULT false, -- the automatic offers also go to drivers who already have deliveries
  ADD COLUMN auto_batch_approval boolean NOT NULL DEFAULT true;  -- and then a manager approves each one before the driver is offered it

CREATE TABLE batch_proposals (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id             uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  driver_id           uuid NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  region_id           uuid NOT NULL REFERENCES regions(id),
  wave                smallint NOT NULL,
  distance_to_anchor_m integer,
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,
  status              text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'WITHDRAWN')),
  decided_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at          timestamptz,
  CONSTRAINT batch_proposals_once UNIQUE (trip_id, driver_id)
);
CREATE INDEX batch_proposals_region_idx ON batch_proposals (region_id, status);
