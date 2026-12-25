-- s032: a burst of trips that need attention must not fill a manager's inbox. While a manager still has an UNREAD
-- MANAGER_ATTENTION notification younger than 15 minutes, the next event is folded into it (count + latest trip)
-- instead of adding a row. Once the manager reads it, or it is older than 15 minutes, the next event starts a new one.
ALTER TABLE notifications ADD COLUMN repeat_count integer NOT NULL DEFAULT 1 CHECK (repeat_count >= 1);

CREATE OR REPLACE FUNCTION notify_managers_trip_event() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  t     trips%ROWTYPE;
  title text;
  route text;
  rcpt  record;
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
  route := 'از ' || t.origin_title || ' به ' || t.destination_title;

  FOR rcpt IN
    SELECT DISTINCT ur.user_id
      FROM user_roles ur
      JOIN role_permissions rp ON rp.role_id = ur.role_id
      JOIN permissions p ON p.id = rp.permission_id AND p.code = 'trips.manage'
     WHERE ur.status = 'ACTIVE'
       AND (ur.scope_type = 'GLOBAL' OR (ur.scope_type = 'REGION' AND ur.scope_id = t.region_id))
  LOOP
    UPDATE notifications
       SET repeat_count = repeat_count + 1,
           title = (repeat_count + 1) || ' مورد نیاز به توجه شما است',
           body = 'آخرین: ' || route,
           trip_id = t.id,
           created_at = now()
     WHERE id = (SELECT id FROM notifications
                  WHERE user_id = rcpt.user_id AND kind = 'MANAGER_ATTENTION' AND read_at IS NULL
                    AND created_at > now() - interval '15 minutes'
                  ORDER BY created_at DESC LIMIT 1);
    IF NOT FOUND THEN
      INSERT INTO notifications (user_id, kind, title, body, trip_id) VALUES (rcpt.user_id, 'MANAGER_ATTENTION', title, route, t.id);
    END IF;
  END LOOP;
  RETURN NEW;
END;
$fn$;
