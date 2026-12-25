-- s020: where the priced distance came from. ROUTER = measured by the server's router; CLIENT = the app's own
-- number (routing off, or the router was down and the number was plausible); STRAIGHT_LINE = a labelled estimate.
ALTER TABLE trips
  ADD COLUMN route_source text NOT NULL DEFAULT 'CLIENT' CHECK (route_source IN ('ROUTER', 'CLIENT', 'STRAIGHT_LINE')),
  ADD COLUMN route_exact boolean NOT NULL DEFAULT false,
  ADD COLUMN route_note text,
  ADD COLUMN claimed_distance_m integer CHECK (claimed_distance_m >= 0);
