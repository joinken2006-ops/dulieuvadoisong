CREATE TABLE IF NOT EXISTS moderation_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  github_login TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_moderation_sessions_expires ON moderation_sessions(expires_at);

CREATE TABLE IF NOT EXISTS moderation_device_auth (
  id TEXT PRIMARY KEY,
  device_code_encrypted TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  interval_seconds INTEGER NOT NULL DEFAULT 5,
  last_polled_at TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moderation_device_auth_expires ON moderation_device_auth(expires_at);
