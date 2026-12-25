-- M5: wallet payment and the money ledger.
-- commission in basis points: 1000 = 10%, 750 = 7.5% (money and rates are integers, never floats)
ALTER TABLE regions ADD COLUMN commission_bps integer NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 5000);

CREATE TABLE wallets (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- append-only. For every settled trip the entries add up to zero (money only moves between accounts).
CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY,
  trip_id uuid REFERENCES trips(id) ON DELETE SET NULL,
  account text NOT NULL CHECK (account IN ('USER', 'PLATFORM')),
  user_id uuid REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('TOPUP', 'ADJUSTMENT', 'TRIP_PAYMENT', 'TRIP_EARNING', 'COMMISSION', 'COMMISSION_DUE')),
  amount bigint NOT NULL CHECK (amount <> 0),
  balance_after bigint,
  note text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((account = 'USER') = (user_id IS NOT NULL))
);
CREATE INDEX ledger_user_idx ON ledger_entries (user_id, id DESC) WHERE user_id IS NOT NULL;
CREATE INDEX ledger_trip_idx ON ledger_entries (trip_id) WHERE trip_id IS NOT NULL;
-- a trip is settled once, whatever happens
CREATE UNIQUE INDEX ledger_trip_once ON ledger_entries (trip_id, kind, account, COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE trip_id IS NOT NULL;

ALTER TABLE trips ADD COLUMN commission_amount integer CHECK (commission_amount >= 0), ADD COLUMN commission_bps integer;
