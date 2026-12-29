-- Account-scoped canvas IDs, upgrade_requests, and free soft-deleted payload storage.
-- Safe to re-run pieces that use IF NOT EXISTS; the table rebuild is idempotent only once.
--
-- Apply to production D1:
--   npx wrangler d1 migrations apply canvasgpt --remote
--
-- Or run the SQL below manually against the canvasgpt database.

-- 1) Recreate canvases with composite PRIMARY KEY (user_id, id) so two accounts
--    can sync the same local canvas id independently. Preserves existing rows.
CREATE TABLE IF NOT EXISTS canvases_v2 (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

INSERT OR IGNORE INTO canvases_v2 (id, user_id, title, data_json, updated_at, deleted_at)
SELECT id, user_id, title, data_json, updated_at, deleted_at FROM canvases;

DROP TABLE IF EXISTS canvases;
ALTER TABLE canvases_v2 RENAME TO canvases;

CREATE INDEX IF NOT EXISTS idx_canvases_user ON canvases(user_id, updated_at);

-- 2) Soft-deleted rows must not keep paying for payload bytes forever.
UPDATE canvases SET data_json = '{}' WHERE deleted_at IS NOT NULL AND data_json != '{}';

-- 3) At most one payment-interest row per signed-in user.
CREATE TABLE IF NOT EXISTS upgrade_requests (
  user_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_upgrade_requests_created ON upgrade_requests(created_at);
