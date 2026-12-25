-- s045: several delivery trips for one driver. A region says how many (max_batch_trips, 1 = as before).
-- Rides stay one per driver, in the database as before; only deliveries may be several. Mixing a ride with deliveries is refused by the API under the driver's row lock.
ALTER TABLE regions ADD COLUMN max_batch_trips integer NOT NULL DEFAULT 1 CHECK (max_batch_trips BETWEEN 1 AND 8);

DROP INDEX trips_one_active_per_driver;
CREATE UNIQUE INDEX trips_one_active_per_driver ON trips (driver_id)
  WHERE driver_id IS NOT NULL AND trip_type <> 'DELIVERY' AND status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP');
