-- s044: delivery of goods. A DELIVERY trip has a recipient; when the driver reaches the destination a numeric code is sent to the recipient,
-- and the delivery counts only when the driver enters that code.
ALTER TABLE trips
  ADD COLUMN recipient_name        text,
  ADD COLUMN recipient_phone       text,
  ADD COLUMN package_note          text,
  ADD COLUMN delivery_arrived_at   timestamptz,           -- the driver is at the destination; the code was made and sent
  ADD COLUMN delivery_code         text,
  ADD COLUMN delivery_code_sms_ok  boolean,               -- false: the text could not be sent, so the sender is shown the code to pass on
  ADD COLUMN delivery_attempts     smallint NOT NULL DEFAULT 0,
  ADD COLUMN delivered_at          timestamptz;

ALTER TABLE trips ADD CONSTRAINT trips_delivery_has_recipient
  CHECK (trip_type <> 'DELIVERY' OR (recipient_name IS NOT NULL AND recipient_phone IS NOT NULL));

-- a delivery has a fixed price: when no GPS track was recorded its distance is the estimated one
ALTER TABLE trips DROP CONSTRAINT IF EXISTS trips_distance_source_check;
ALTER TABLE trips ADD CONSTRAINT trips_distance_source_check CHECK (distance_source IN ('GPS', 'DRIVER', 'ESTIMATE'));
