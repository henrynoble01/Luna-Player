# Agent 09 — SQLite Persistence, History, and Preferences

## Objective

Create the local SQLite layer from the first migration and expose the persistence commands needed for resume playback, Continue Watching, Recently Played, history management, last-folder restoration, and UI preferences. This agent owns data durability; it does not own scanning, playback, thumbnails, or app registration.

## Owned paths

- `src-tauri/src/database/**`
- `src-tauri/src/commands/media.rs`
- `src-tauri/src/commands/history.rs`
- `src-tauri/src/commands/home.rs`
- `src-tauri/src/commands/settings.rs`

Do not edit `Cargo.toml`, `contracts.rs`, `lib.rs`, `commands/mod.rs`, or any other backend/frontend feature. Put shared type changes in a handoff to Agent 01.

## Database location and connection

Use the Tauri application data directory and create a Luna-specific SQLite file, for example `luna-player.sqlite3`. Never place the database beside the media files. Create parent directories as needed and return a structured `database` error if the location cannot be initialized.

Use one connection manager owned by the database module. Configure a busy timeout and a safe journal mode for a desktop app. Keep writes serialized and queries short; do not hold a connection while probing media or generating thumbnails. A migration runner must execute before any command is registered for use.

## Migration 0001

Create a migration file under the owned migrations directory with the product-plan tables:

```sql
media_items (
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
)

playback_state (
  media_id TEXT PRIMARY KEY REFERENCES media_items(id) ON DELETE CASCADE,
  position_ms INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  last_played_at TEXT,
  play_count INTEGER NOT NULL DEFAULT 0,
  last_audio_track INTEGER,
  last_subtitle_track INTEGER
)

play_sessions (
  id TEXT PRIMARY KEY,
  media_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  last_position_ms INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0
)

app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_folder TEXT,
  last_opened_media TEXT,
  view_mode TEXT NOT NULL DEFAULT 'grid',
  density TEXT NOT NULL DEFAULT 'comfortable',
  thumbnail_size INTEGER NOT NULL DEFAULT 220,
  sort_field TEXT NOT NULL DEFAULT 'name',
  sort_direction TEXT NOT NULL DEFAULT 'asc',
  theme TEXT NOT NULL DEFAULT 'system'
)
```

Add indexes for recent playback ordering, active/incomplete items, canonical path lookup, and session lookup. Use a schema-version table or the migration mechanism's standard table; rerunning startup must be idempotent.

## Repository boundaries

Keep SQL and row conversion inside `database/`. Expose repositories/services to command files rather than embedding SQL in each command. Suggested modules:

- `connection.rs`: path, connection, migration bootstrap;
- `migrations/`: immutable numbered SQL files;
- `models.rs`: row types and conversion;
- `media_repository.rs`: media upsert/fingerprint lookup;
- `playback_repository.rs`: current state and session updates;
- `history_repository.rs`: recent ordering, remove, clear;
- `settings_repository.rs`: one-row preferences;
- `mod.rs`: public database state and transaction helpers.

## Commands

Implement the commands listed in Agent 01's service contract:

- `get_resume_state(media_id)`;
- `save_playback_state(input)`;
- `get_home_sections()`;
- `get_history()`;
- `remove_history(media_id)`;
- `clear_history()`;
- `get_preferences()`;
- `save_preferences(settings)`.

The playback-save input must carry the media reference/metadata needed to upsert or refresh `media_items`, plus position, duration, completion, and optional track IDs. Make this operation a transaction: upsert the current media fingerprint, update `playback_state`, and insert/update the relevant `play_sessions` row. Increment `play_count` only when a new session is started, not on every position write.

When `get_resume_state` sees a stored size/modified timestamp that no longer matches the current file, return no resumable position and mark the item unavailable or stale according to the contract. Do not try to identify moved/renamed files in the MVP; the future content signature is explicitly deferred.

Apply the completion rule consistently: final 30–60 seconds or approximately 95% of duration, with a safe special case for very short media. Store `completed = 1` and reset to zero on the next deliberate Start Over.

`get_home_sections` should return a bounded Continue Watching list (unfinished, recent-first) and Recently Played list. Join media metadata so missing paths still render with `available = false`.

`get_history` must be deterministic: last-played descending, then file name/path as a tie-breaker. Clear history should remove play sessions and playback state while leaving the media catalog/settings intact unless the product UI explicitly asks for a full reset.

Validate all enum-like settings against the shared contract before writing. Reject invalid sizes, sort fields, and theme values with `invalid_settings` rather than storing arbitrary strings.

## Privacy and failure behavior

- Keep all data local; do not add telemetry or network access.
- Use parameterized SQL for every value.
- Return structured database errors without including SQL statements or sensitive connection internals.
- Treat a locked/corrupt database as a recoverable startup error with a clear message; never silently create a second database in a different directory.
- Ensure migrations run in a transaction and report the migration number on failure.

## Tests

Add database tests within owned Rust files or a temporary database helper for migration idempotence, default settings, upsert/fingerprint replacement, resume threshold/completion, recent ordering, remove/clear behavior, missing file handling, and migration rollback. Agent 12 adds cross-command integration tests in its own paths.

## Handoff

Report migration version, database path policy, command request shapes, completion thresholds, and the initialization function Agent 11 must call when constructing Tauri managed state.

