-- M3 live tracking: the driver's latest position, the GPS track of a trip in progress, and where a trip's distance came from.
CREATE TABLE driver_locations (
  driver_id uuid PRIMARY KEY REFERENCES drivers(id) ON DELETE CASCADE,
  location geometry(Point, 4326) NOT NULL,
  accuracy_m real,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trip_track_points (
  id bigserial PRIMARY KEY,
  trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  location geometry(Point, 4326) NOT NULL,
  accuracy_m real,
  recorded_at timestamptz NOT NULL,
  segment_m real NOT NULL DEFAULT 0 CHECK (segment_m >= 0)
);
CREATE INDEX trip_track_points_trip_idx ON trip_track_points (trip_id, id);

ALTER TABLE trips ADD COLUMN distance_source text CHECK (distance_source IN ('GPS', 'DRIVER'));
