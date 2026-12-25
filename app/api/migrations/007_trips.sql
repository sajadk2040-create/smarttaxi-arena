-- M3 trips, first slice: the passenger's request with its price snapshot, and an event log.
-- Statuses follow the legacy lifecycle: REQUESTED -> ASSIGNED -> ACCEPTED -> ARRIVED -> ON_TRIP -> COMPLETED, or CANCELLED.
CREATE TABLE trips (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                   text NOT NULL,
  client_request_id      uuid NOT NULL,
  passenger_id           uuid NOT NULL REFERENCES users(id),
  region_id              uuid NOT NULL REFERENCES regions(id),
  status                 text NOT NULL DEFAULT 'REQUESTED'
    CHECK (status IN ('REQUESTED', 'ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP', 'COMPLETED', 'CANCELLED')),
  trip_type              text NOT NULL DEFAULT 'ONE_WAY' CHECK (trip_type IN ('ONE_WAY', 'ROUND_TRIP', 'MULTI_STOP', 'DELIVERY')),
  payment_method         text NOT NULL CHECK (payment_method IN ('CASH', 'ONLINE')),
  origin_title           text NOT NULL,
  origin_address         text NOT NULL,
  origin_point           geometry(Point, 4326) NOT NULL,
  destination_title      text NOT NULL,
  destination_address    text NOT NULL,
  destination_point      geometry(Point, 4326) NOT NULL,
  estimated_distance_m   integer NOT NULL CHECK (estimated_distance_m >= 0),
  estimated_duration_min integer NOT NULL CHECK (estimated_duration_min >= 0),
  vehicle_type           text,
  pricing_policy_id      uuid NOT NULL REFERENCES pricing_policies(id),
  estimated_fare         integer NOT NULL CHECK (estimated_fare >= 0),
  fare_components        jsonb NOT NULL,
  passenger_note         text,
  driver_id              uuid REFERENCES drivers(id),
  vehicle_id             uuid REFERENCES vehicles(id),
  requested_at           timestamptz NOT NULL DEFAULT now(),
  accepted_at            timestamptz,
  arrived_at             timestamptz,
  started_at             timestamptz,
  completed_at           timestamptz,
  cancelled_at           timestamptz,
  cancel_reason          text,
  cancelled_by           uuid REFERENCES users(id) ON DELETE SET NULL,
  actual_distance_m      integer CHECK (actual_distance_m >= 0),
  actual_duration_min    integer CHECK (actual_duration_min >= 0),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT trips_code_unique UNIQUE (code),
  CONSTRAINT trips_client_request_unique UNIQUE (passenger_id, client_request_id),
  CONSTRAINT trips_cancel_consistent CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL))
);
CREATE INDEX trips_passenger_idx ON trips (passenger_id, requested_at DESC);
CREATE INDEX trips_region_status_idx ON trips (region_id, status);
-- a passenger has at most one trip in progress at a time
CREATE UNIQUE INDEX trips_one_active_per_passenger ON trips (passenger_id)
  WHERE status IN ('REQUESTED', 'ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP');
CREATE TRIGGER trips_updated_at BEFORE UPDATE ON trips
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE trip_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id         uuid NOT NULL REFERENCES trips(id),
  event_type      text NOT NULL,
  previous_status text,
  new_status      text,
  actor_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_role      text NOT NULL,
  description     text,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trip_events_trip_idx ON trip_events (trip_id, created_at);
