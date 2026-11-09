CREATE TABLE IF NOT EXISTS library_probe_cache (
    canonical_path TEXT PRIMARY KEY,
    media_id TEXT NOT NULL,
    recognized_video INTEGER NOT NULL
);
