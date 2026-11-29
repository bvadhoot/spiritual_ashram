-- Donation register: website pledges, office-confirmed gifts and an audit trail.
-- Amounts are stored in paise so totals never drift.
CREATE TABLE IF NOT EXISTS donations (
  id              TEXT PRIMARY KEY,
  reference       TEXT NOT NULL UNIQUE,
  created_at      TEXT NOT NULL,
  created_on      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pledged'
                  CHECK (status IN ('pledged','received','cancelled')),

  donor_name      TEXT NOT NULL,
  donor_phone     TEXT NOT NULL,
  donor_email     TEXT,
  amount_paise    INTEGER NOT NULL CHECK (amount_paise > 0),
  currency        TEXT NOT NULL DEFAULT 'INR',
  designation     TEXT NOT NULL,
  recurring       INTEGER NOT NULL DEFAULT 0 CHECK (recurring IN (0,1)),
  updates_opt_in  INTEGER NOT NULL DEFAULT 0 CHECK (updates_opt_in IN (0,1)),
  member_enrolled INTEGER NOT NULL DEFAULT 0 CHECK (member_enrolled IN (0,1)),

  source          TEXT NOT NULL DEFAULT 'website'
                  CHECK (source IN ('website','office')),
  payment_mode    TEXT CHECK (payment_mode IS NULL OR payment_mode IN
                  ('upi','bank','cash','cheque','other')),
  transaction_ref TEXT,
  received_on     TEXT,
  received_by     TEXT,
  receipt_no      TEXT,
  cancelled_at    TEXT,
  cancelled_by    TEXT,
  cancel_reason   TEXT,
  note            TEXT
);

CREATE INDEX IF NOT EXISTS idx_donations_created_on
  ON donations(created_on DESC);
CREATE INDEX IF NOT EXISTS idx_donations_status_created
  ON donations(status, created_on DESC);
CREATE INDEX IF NOT EXISTS idx_donations_received_on
  ON donations(received_on);
CREATE INDEX IF NOT EXISTS idx_donations_phone
  ON donations(donor_phone);

CREATE TABLE IF NOT EXISTS donation_events (
  id          TEXT PRIMARY KEY,
  donation_id TEXT NOT NULL,
  action      TEXT NOT NULL
              CHECK (action IN ('created','received','cancelled','updated','receipted')),
  from_status TEXT,
  to_status   TEXT,
  actor       TEXT NOT NULL,
  detail      TEXT,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_donation_events_donation
  ON donation_events(donation_id, created_at);
