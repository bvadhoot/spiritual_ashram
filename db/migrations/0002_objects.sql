-- Content store used when R2 is not available (for example the preview Worker).
-- Holds the same keys R2 would: JSON documents under ashram/public or
-- ashram/private, and uploaded photographs under ashram/uploads.
-- D1 caps a row at 2 MB, so uploads are limited in lib/storage.ts before write.
CREATE TABLE IF NOT EXISTS objects (
  object_key    TEXT PRIMARY KEY,
  body          BLOB NOT NULL,
  content_type  TEXT NOT NULL DEFAULT 'application/octet-stream',
  cache_control TEXT,
  updated_at    TEXT NOT NULL
);
