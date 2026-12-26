CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 's3',
  endpoint TEXT NOT NULL,
  bucket TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'auto',
  access_key_id TEXT NOT NULL,
  secret_enc TEXT NOT NULL,
  url_style TEXT NOT NULL DEFAULT 'virtual-host',
  quota_gb REAL NOT NULL DEFAULT 10,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stars (
  storage_id TEXT NOT NULL,
  file_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (storage_id, file_key)
);

CREATE TABLE IF NOT EXISTS shares (
  code TEXT PRIMARY KEY,
  storage_id TEXT NOT NULL,
  file_key TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  pass_hash TEXT,
  expires_at INTEGER,
  downloads INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS images (
  code TEXT PRIMARY KEY,
  storage_id TEXT NOT NULL,
  file_key TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
  node_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hostname TEXT,
  ip TEXT,
  os TEXT,
  cpu_cores INTEGER NOT NULL DEFAULT 1,
  load1 REAL NOT NULL DEFAULT 0,
  mem_total INTEGER NOT NULL DEFAULT 0,
  mem_used INTEGER NOT NULL DEFAULT 0,
  disk_total INTEGER NOT NULL DEFAULT 0,
  disk_used INTEGER NOT NULL DEFAULT 0,
  uptime INTEGER NOT NULL DEFAULT 0,
  aria2_active INTEGER NOT NULL DEFAULT 0,
  default_storage_id TEXT,
  target_prefix TEXT,
  tasks_json TEXT,
  upload_log TEXT,
  net_rx_total INTEGER NOT NULL DEFAULT 0,
  net_tx_total INTEGER NOT NULL DEFAULT 0,
  net_rx_speed INTEGER NOT NULL DEFAULT 0,
  net_tx_speed INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS node_cmds (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL,
  cmd_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_images_key ON images(storage_id, file_key);
CREATE INDEX IF NOT EXISTS idx_shares_key ON shares(storage_id, file_key);
CREATE INDEX IF NOT EXISTS idx_node_cmds_node ON node_cmds(node_id, created_at);
