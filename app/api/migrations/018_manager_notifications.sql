-- s027: region managers (and global managers) get an in-app notification when a trip needs attention:
-- the driver rejected it, the driver did not answer in time (it is back in the queue), or a booking was cancelled
-- by the system. Recipients: everyone who holds trips.manage globally or for the trip's region.
CREATE FUNCTION notify_managers_trip_event() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  t     trips%ROWTYPE;
  title text;
BEGIN
  title := CASE
    WHEN NEW.event_type = 'TRIP_REJECTED' THEN 'راننده سفر را رد کرد؛ سفر به صف برگشت'
    WHEN NEW.event_type = 'OFFER_EXPIRED' THEN 'مهلت پاسخ راننده تمام شد؛ سفر به صف برگشت'
    WHEN NEW.event_type = 'TRIP_CANCELLED' AND NEW.actor_role = 'SYSTEM' THEN 'رزرو بدون اجرا لغو شد'
    ELSE NULL
  END;
  IF title IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO t FROM trips WHERE id = NEW.trip_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  INSERT INTO notifications (user_id, kind, title, body, trip_id)
  SELECT DISTINCT ur.user_id, 'MANAGER_ATTENTION', title, 'از ' || t.origin_title || ' به ' || t.destination_title, t.id
    FROM user_roles ur
    JOIN role_permissions rp ON rp.role_id = ur.role_id
    JOIN permissions p ON p.id = rp.permission_id AND p.code = 'trips.manage'
   WHERE ur.status = 'ACTIVE'
     AND (ur.scope_type = 'GLOBAL' OR (ur.scope_type = 'REGION' AND ur.scope_id = t.region_id));
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER trip_events_notify_managers AFTER INSERT ON trip_events
  FOR EACH ROW EXECUTE FUNCTION notify_managers_trip_event();
