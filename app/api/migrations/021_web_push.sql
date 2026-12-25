-- s034: Web Push. Subscriptions are per browser (endpoint is unique); the server's VAPID key pair is made once and kept here.
-- Notifications gain push_sent_at so the background job pushes each one at most once.
CREATE TABLE push_config (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  public_key  text NOT NULL,
  private_jwk jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE push_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   text NOT NULL UNIQUE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id, created_at DESC);

ALTER TABLE notifications ADD COLUMN push_sent_at timestamptz;
UPDATE notifications SET push_sent_at = now(); -- everything before this migration is history: never pushed
CREATE INDEX notifications_created_idx ON notifications (created_at);
