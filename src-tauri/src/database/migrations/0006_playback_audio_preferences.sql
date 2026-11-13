CREATE TABLE playback_audio_preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    volume INTEGER NOT NULL DEFAULT 100 CHECK (volume BETWEEN 0 AND 200),
    last_non_zero_volume INTEGER NOT NULL DEFAULT 100 CHECK (last_non_zero_volume BETWEEN 1 AND 200)
);
INSERT INTO playback_audio_preferences (id) VALUES (1);
