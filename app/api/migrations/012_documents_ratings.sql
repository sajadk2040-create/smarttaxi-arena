-- M4: photos of the driver's documents (reviewed by managers) and ratings after a trip.
CREATE TABLE driver_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('LICENSE', 'VEHICLE_CARD', 'INSURANCE')),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  data bytea NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  review_note text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  UNIQUE (driver_id, kind)
);

CREATE TABLE trip_ratings (
  trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  rater_role text NOT NULL CHECK (rater_role IN ('PASSENGER', 'DRIVER')),
  rater_id uuid NOT NULL REFERENCES users(id),
  ratee_id uuid NOT NULL REFERENCES users(id),
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR char_length(comment) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trip_id, rater_role)
);
CREATE INDEX trip_ratings_ratee_idx ON trip_ratings (ratee_id, rater_role);
