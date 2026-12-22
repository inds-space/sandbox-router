CREATE TABLE IF NOT EXISTS router_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS sandboxes (
  id TEXT PRIMARY KEY,
  sandbox_key TEXT UNIQUE,
  provider TEXT NOT NULL,
  provider_sandbox_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  labels_json TEXT NOT NULL DEFAULT '{}',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sandboxes_provider ON sandboxes(provider);
CREATE INDEX IF NOT EXISTS idx_sandboxes_provider_id ON sandboxes(provider, provider_sandbox_id);
CREATE INDEX IF NOT EXISTS idx_sandboxes_status ON sandboxes(status);
