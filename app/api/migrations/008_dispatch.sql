-- M3 dispatch, first slice: a driver goes online/offline, a manager assigns a trip, the driver accepts or rejects.
ALTER TABLE drivers
  ADD COLUMN is_online boolean NOT NULL DEFAULT false,
  ADD COLUMN online_changed_at timestamptz;

ALTER TABLE trips
  ADD COLUMN assigned_at timestamptz,
  ADD COLUMN assignment_expires_at timestamptz,
  ADD COLUMN assigned_by uuid REFERENCES users(id) ON DELETE SET NULL;

-- a driver has at most one trip in progress at a time (enforced by the database, not only by the API)
CREATE UNIQUE INDEX trips_one_active_per_driver ON trips (driver_id)
  WHERE driver_id IS NOT NULL AND status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP');
CREATE INDEX trips_driver_idx ON trips (driver_id, requested_at DESC) WHERE driver_id IS NOT NULL;
CREATE INDEX trips_offer_expiry_idx ON trips (assignment_expires_at) WHERE status = 'ASSIGNED';
