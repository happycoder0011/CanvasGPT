-- Durable per-account and site-wide daily counters for shared GEMINI_API_KEY usage.
-- Apply with: npx wrangler d1 migrations apply canvasgpt --remote

CREATE TABLE IF NOT EXISTS ai_usage_daily (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, kind)
);
