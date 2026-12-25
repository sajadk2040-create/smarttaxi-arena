-- M3 trip progress: arrival, start and completion with the real distance and the final fare.
ALTER TABLE trips
  ADD COLUMN final_fare integer CHECK (final_fare >= 0),
  ADD COLUMN final_fare_components jsonb;

-- a completed trip always carries what it was charged for
ALTER TABLE trips ADD CONSTRAINT trips_completed_consistent CHECK (
  status <> 'COMPLETED'
  OR (completed_at IS NOT NULL AND final_fare IS NOT NULL AND actual_distance_m IS NOT NULL AND actual_duration_min IS NOT NULL)
);
