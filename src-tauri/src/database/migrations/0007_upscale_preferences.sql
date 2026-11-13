ALTER TABLE app_settings ADD COLUMN upscale_preset TEXT NOT NULL DEFAULT 'off' CHECK (upscale_preset IN ('off', 'balanced', 'auto'));
