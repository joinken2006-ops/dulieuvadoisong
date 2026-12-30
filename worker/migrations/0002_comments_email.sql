ALTER TABLE comments ADD COLUMN moderation_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_comments_author_status ON comments(author_email, status, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_ip_created ON comments(ip_hash, created_at);

ALTER TABLE subscribers ADD COLUMN unsubscribe_token_hash TEXT;
ALTER TABLE subscribers ADD COLUMN provider TEXT;
ALTER TABLE subscribers ADD COLUMN provider_status TEXT;
ALTER TABLE subscribers ADD COLUMN provider_synced_at TEXT;
ALTER TABLE subscribers ADD COLUMN updated_at TEXT;

CREATE TABLE IF NOT EXISTS rate_limit_events (
  id TEXT PRIMARY KEY,
  bucket TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_bucket_ip_created
  ON rate_limit_events(bucket, ip_hash, created_at);
