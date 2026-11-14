ALTER TABLE app_settings ADD COLUMN audio_noise_reduction INTEGER NOT NULL DEFAULT 0 CHECK (audio_noise_reduction IN (0, 1));
ALTER TABLE app_settings ADD COLUMN audio_dialogue_clarity INTEGER NOT NULL DEFAULT 0 CHECK (audio_dialogue_clarity IN (0, 1));
