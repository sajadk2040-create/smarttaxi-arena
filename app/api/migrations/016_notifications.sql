-- s023: in-app notification inbox. Rows are written by a trigger on trip_events, so every code path
-- that records a trip event (manual and automatic dispatch, progress, cancel, expiry) notifies without extra code.
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  title      text NOT NULL,
  body       text,
  trip_id    uuid REFERENCES trips(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

CREATE FUNCTION notify_trip_event() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  t        trips%ROWTYPE;
  drv_user uuid;
  prev_user uuid;
  route    text;
BEGIN
  SELECT * INTO t FROM trips WHERE id = NEW.trip_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  route := 'از ' || t.origin_title || ' به ' || t.destination_title;

  IF NEW.event_type IN ('TRIP_ASSIGNED', 'TRIP_AUTO_ASSIGNED', 'TRIP_REASSIGNED') THEN
    SELECT user_id INTO drv_user FROM drivers WHERE id = (NEW.metadata->>'driverId')::uuid;
    IF drv_user IS NOT NULL THEN
      INSERT INTO notifications (user_id, kind, title, body, trip_id)
      VALUES (drv_user, 'OFFER', 'پیشنهاد سفر جدید', route || '. فرصت پاسخ: ' || COALESCE((NEW.metadata->>'offerSeconds')::int / 60, 2) || ' دقیقه', t.id);
    END IF;
    IF NEW.event_type = 'TRIP_REASSIGNED' THEN
      SELECT user_id INTO prev_user FROM drivers WHERE id = (NEW.metadata->>'previousDriverId')::uuid;
      IF prev_user IS NOT NULL AND prev_user IS DISTINCT FROM drv_user THEN
        INSERT INTO notifications (user_id, kind, title, body, trip_id)
        VALUES (prev_user, 'OFFER_WITHDRAWN', 'پیشنهاد سفر پس گرفته شد', route, t.id);
      END IF;
    END IF;

  ELSIF NEW.event_type = 'OFFER_EXPIRED' THEN
    SELECT user_id INTO drv_user FROM drivers WHERE id = (NEW.metadata->>'driverId')::uuid;
    IF drv_user IS NOT NULL THEN
      INSERT INTO notifications (user_id, kind, title, body, trip_id)
      VALUES (drv_user, 'OFFER_EXPIRED', 'مهلت پاسخ به سفر تمام شد', route, t.id);
    END IF;

  ELSIF NEW.event_type = 'TRIP_ACCEPTED' THEN
    INSERT INTO notifications (user_id, kind, title, body, trip_id)
    VALUES (t.passenger_id, 'TRIP_ACCEPTED', 'راننده سفر را پذیرفت', route, t.id);

  ELSIF NEW.event_type = 'TRIP_ARRIVED' THEN
    INSERT INTO notifications (user_id, kind, title, body, trip_id)
    VALUES (t.passenger_id, 'TRIP_ARRIVED', 'راننده به مبدأ رسید', route, t.id);

  ELSIF NEW.event_type = 'TRIP_COMPLETED' THEN
    INSERT INTO notifications (user_id, kind, title, body, trip_id)
    VALUES (t.passenger_id, 'TRIP_COMPLETED', 'سفر پایان یافت', route, t.id);

  ELSIF NEW.event_type = 'TRIP_CANCELLED' THEN
    IF NEW.actor_role = 'MANAGER' THEN
      INSERT INTO notifications (user_id, kind, title, body, trip_id)
      VALUES (t.passenger_id, 'TRIP_CANCELLED', 'سفر توسط مدیر لغو شد', COALESCE(NEW.description, route), t.id);
    END IF;
    IF t.driver_id IS NOT NULL AND NEW.previous_status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED', 'ON_TRIP') THEN
      SELECT user_id INTO drv_user FROM drivers WHERE id = t.driver_id;
      IF drv_user IS NOT NULL THEN
        INSERT INTO notifications (user_id, kind, title, body, trip_id)
        VALUES (drv_user, 'TRIP_CANCELLED',
                CASE WHEN NEW.actor_role = 'MANAGER' THEN 'سفر توسط مدیر لغو شد' ELSE 'مسافر سفر را لغو کرد' END,
                route, t.id);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER trip_events_notify AFTER INSERT ON trip_events
  FOR EACH ROW EXECUTE FUNCTION notify_trip_event();
