ALTER TABLE app_settings ADD COLUMN skip_animation INTEGER NOT NULL DEFAULT 1
    CHECK (skip_animation IN (0, 1));
