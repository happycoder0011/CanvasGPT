-- Billing (Dodo), early access, feedback, webhook idempotency, daily analytics counters.
-- Apply with: npx wrangler d1 migrations apply canvasgpt --remote

-- Subscription / early-access fields on users (is_pro remains the paid flag; early access is time-boxed).
ALTER TABLE users ADD COLUMN dodo_customer_id TEXT;
ALTER TABLE users ADD COLUMN dodo_subscription_id TEXT;
ALTER TABLE users ADD COLUMN subscription_status TEXT;
ALTER TABLE users ADD COLUMN early_access_until TEXT;
ALTER TABLE users ADD COLUMN early_access_claimed_at TEXT;

-- Atomic early-access counter (owner claims are excluded in application logic).
CREATE TABLE IF NOT EXISTS early_access_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  claimed_count INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO early_access_meta (id, claimed_count) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS early_access_claims (
  user_id TEXT PRIMARY KEY,
  claimed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_feedback_user_created ON feedback(user_id, created_at);

-- Standard Webhooks idempotency (webhook-id header).
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

-- Privacy-preserving first-party analytics: aggregated daily counters only (no PII / content).
CREATE TABLE IF NOT EXISTS analytics_daily (
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event)
);
