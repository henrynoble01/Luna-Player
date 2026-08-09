CREATE TABLE IF NOT EXISTS media_items (
    id TEXT PRIMARY KEY,
    canonical_path TEXT NOT NULL UNIQUE,
    file_name TEXT NOT NULL,
    extension TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    modified_at TEXT NOT NULL,
    duration_ms INTEGER,
    width INTEGER,
    height INTEGER,
    thumbnail_key TEXT,
    available INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS playback_state (
    media_id TEXT PRIMARY KEY REFERENCES media_items(id) ON DELETE CASCADE,
    position_ms INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    last_played_at TEXT,
    play_count INTEGER NOT NULL DEFAULT 0,
    last_audio_track INTEGER,
    last_subtitle_track INTEGER
);

CREATE TABLE IF NOT EXISTS play_sessions (
    id TEXT PRIMARY KEY,
    media_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    last_position_ms INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_folder TEXT,
    last_opened_media TEXT,
    view_mode TEXT NOT NULL DEFAULT 'grid',
    density TEXT NOT NULL DEFAULT 'comfortable',
    thumbnail_size INTEGER NOT NULL DEFAULT 220,
    sort_field TEXT NOT NULL DEFAULT 'name',
    sort_direction TEXT NOT NULL DEFAULT 'asc',
    theme TEXT NOT NULL DEFAULT 'system'
);

CREATE INDEX IF NOT EXISTS idx_playback_recent
    ON playback_state (last_played_at DESC, media_id);

CREATE INDEX IF NOT EXISTS idx_playback_incomplete_recent
    ON playback_state (completed, last_played_at DESC, media_id);

CREATE INDEX IF NOT EXISTS idx_media_canonical_path
    ON media_items (canonical_path);

CREATE INDEX IF NOT EXISTS idx_sessions_media_started
    ON play_sessions (media_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_sessions_active
    ON play_sessions (media_id, ended_at, started_at DESC);

INSERT OR IGNORE INTO app_settings (id) VALUES (1);

