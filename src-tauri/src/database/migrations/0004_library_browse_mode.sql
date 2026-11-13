ALTER TABLE app_settings ADD COLUMN library_browse_mode TEXT NOT NULL DEFAULT 'folders'
    CHECK (library_browse_mode IN ('folders', 'all'));
