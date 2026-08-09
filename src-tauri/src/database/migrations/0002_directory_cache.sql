CREATE TABLE IF NOT EXISTS directory_cache (
    canonical_path TEXT NOT NULL,
    options_json TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (canonical_path, options_json)
);

CREATE INDEX IF NOT EXISTS idx_directory_cache_updated
    ON directory_cache (updated_at DESC);
