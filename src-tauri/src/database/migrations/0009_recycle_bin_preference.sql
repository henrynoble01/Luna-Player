ALTER TABLE app_settings ADD COLUMN include_recycle_bin INTEGER NOT NULL DEFAULT 0
    CHECK (include_recycle_bin IN (0, 1));
