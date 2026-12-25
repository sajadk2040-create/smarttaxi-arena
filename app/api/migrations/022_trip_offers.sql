-- s043: a waiting trip is offered to SEVERAL nearby drivers at once, in widening waves, and the first driver to take it gets it.
-- Offering is not assigning: the trip stays REQUESTED until a driver takes it (POST /trips/:id/claim).
ALTER TABLE regions
  ADD COLUMN offer_window_seconds integer NOT NULL DEFAULT 120 CHECK (offer_window_seconds BETWEEN 30 AND 900),
  ADD COLUMN offer_wave_seconds   integer NOT NULL DEFAULT 20  CHECK (offer_wave_seconds BETWEEN 5 AND 300),
  -- how many drivers (the nearest first, counting those already offered) should have the trip in wave 1, 2, 3, ...; the last size repeats
  ADD COLUMN offer_wave_sizes     integer[] NOT NULL DEFAULT '{3,5,8,12}'
    CHECK (cardinality(offer_wave_sizes) BETWEEN 1 AND 8 AND 1 <= ALL (offer_wave_sizes) AND 50 >= ALL (offer_wave_sizes));

ALTER TABLE trips
  ADD COLUMN offers_started_at timestamptz,
  ADD COLUMN offers_ends_at    timestamptz,
  ADD COLUMN offers_closed_at  timestamptz; -- the window ran out with nobody taking it: it waits for a manager

CREATE TABLE trip_offers (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id              uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  driver_id            uuid NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  wave                 smallint NOT NULL,
  distance_to_origin_m integer,
  offered_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL,
  status               text NOT NULL DEFAULT 'OFFERED' CHECK (status IN ('OFFERED', 'TAKEN', 'LOST', 'REJECTED', 'EXPIRED', 'WITHDRAWN')),
  responded_at         timestamptz,
  CONSTRAINT trip_offers_once UNIQUE (trip_id, driver_id)
);
CREATE INDEX trip_offers_driver_idx ON trip_offers (driver_id, status);
CREATE INDEX trip_offers_trip_idx ON trip_offers (trip_id, status);
