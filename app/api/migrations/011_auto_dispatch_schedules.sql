-- M3: automatic dispatch per region, and drivers' weekly working hours.
ALTER TABLE regions
  ADD COLUMN dispatch_mode text NOT NULL DEFAULT 'MANUAL' CHECK (dispatch_mode IN ('MANUAL', 'AUTO'));

-- weekday 0 = Saturday ... 6 = Friday (Iranian week); minutes are Tehran local time.
-- A driver with no rows has no restriction. An overnight shift is two rows (until 24:00, and from 00:00 the next day).
CREATE TABLE driver_schedules (
  driver_id uuid NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min smallint NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min smallint NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  CHECK (end_min > start_min),
  PRIMARY KEY (driver_id, weekday, start_min)
);
