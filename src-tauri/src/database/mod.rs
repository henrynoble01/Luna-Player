//! Local persistence for media metadata, playback state, history, and settings.
//!
//! This module deliberately owns all SQLite access. Command modules should only
//! translate Tauri arguments and delegate to the repositories below.

pub(crate) mod audio_preferences_repository;
mod connection;
mod directory_cache_repository;
mod history_repository;
mod home_repository;
mod media_repository;
mod migrations;
mod models;
mod playback_repository;
mod recovery;
mod settings_repository;

pub use connection::DatabaseState;
pub(crate) use media_repository::IndexedVideos;
pub(crate) use recovery::save_backup;
pub(crate) use settings_repository::include_recycle_bin;

const VISIBLE_MEDIA: &str =
    "luna_visible_path(canonical_path, (SELECT include_recycle_bin FROM app_settings WHERE id = 1))";

use crate::contracts::{CommandError, CommandErrorCode};

pub(crate) fn database_error(message: impl Into<String>) -> CommandError {
    CommandError {
        code: CommandErrorCode::Database,
        message: message.into(),
        path: None,
    }
}

pub(crate) fn invalid_settings_error(message: impl Into<String>) -> CommandError {
    CommandError {
        code: CommandErrorCode::InvalidSettings,
        message: message.into(),
        path: None,
    }
}

pub(crate) fn invalid_path_error(message: impl Into<String>) -> CommandError {
    CommandError {
        code: CommandErrorCode::InvalidPath,
        message: message.into(),
        path: None,
    }
}

pub(crate) fn internal_database_error() -> CommandError {
    database_error("The local database returned invalid stored data.")
}

/// Initialize the single application database from Tauri's app-data directory.
///
/// Agent 11 should call this before managing `DatabaseState` and before the
/// persistence commands can be invoked:
/// `database::initialize_from_app(&app.handle())`.
pub fn initialize_from_app(app: &tauri::AppHandle) -> Result<DatabaseState, CommandError> {
    connection::DatabaseState::initialize_from_app(app)
}

pub(crate) fn current_timestamp() -> String {
    models::current_timestamp()
}

pub(crate) fn load_preferences(
    state: &DatabaseState,
) -> Result<crate::contracts::AppSettings, CommandError> {
    settings_repository::get(state)
}

pub(crate) fn load_history(
    state: &DatabaseState,
) -> Result<Vec<crate::contracts::HistoryItem>, CommandError> {
    history_repository::get_history(state)
}

pub(crate) fn remove_history(state: &DatabaseState, media_id: &str) -> Result<(), CommandError> {
    history_repository::remove(state, media_id)
}

pub(crate) fn clear_history(state: &DatabaseState) -> Result<(), CommandError> {
    history_repository::clear(state)
}

pub(crate) fn load_home_sections(
    state: &DatabaseState,
) -> Result<crate::contracts::HomeSections, CommandError> {
    home_repository::get(state)
}

pub(crate) fn load_resume_state(
    state: &DatabaseState,
    media_id: &str,
) -> Result<Option<crate::contracts::PlaybackState>, CommandError> {
    playback_repository::get_resume_state(state, media_id)
}

pub(crate) fn save_playback_state(
    state: &DatabaseState,
    input: &crate::contracts::SavePlaybackStateInput,
) -> Result<crate::contracts::PlaybackState, CommandError> {
    playback_repository::save(state, input)
}

pub(crate) fn save_preferences(
    state: &DatabaseState,
    settings: &crate::contracts::AppSettings,
) -> Result<crate::contracts::AppSettings, CommandError> {
    settings_repository::save(state, settings)
}

pub(crate) fn get_directory_cache(
    state: &DatabaseState,
    canonical_path: &str,
    options_json: &str,
    fingerprint: &str,
) -> Result<Option<crate::contracts::DirectorySnapshot>, CommandError> {
    directory_cache_repository::get(state, canonical_path, options_json, fingerprint)
}

pub(crate) fn save_directory_cache(
    state: &DatabaseState,
    canonical_path: &str,
    options_json: &str,
    fingerprint: &str,
    snapshot: &crate::contracts::DirectorySnapshot,
) -> Result<(), CommandError> {
    directory_cache_repository::put(state, canonical_path, options_json, fingerprint, snapshot)
}

pub(crate) fn load_library_videos(
    state: &DatabaseState,
) -> Result<Vec<crate::contracts::MediaItem>, CommandError> {
    media_repository::list_videos(state)
}

pub(crate) fn index_library_videos(
    state: &DatabaseState,
    candidates: Vec<crate::contracts::MediaItem>,
) -> Result<IndexedVideos, CommandError> {
    media_repository::index_videos(state, candidates)
}

pub(crate) fn library_probe_result(
    state: &DatabaseState,
    media: &crate::contracts::MediaItem,
) -> Result<Option<bool>, CommandError> {
    media_repository::read_probe_result(&*state.connection()?, media)
}

pub(crate) fn record_library_probe(
    state: &DatabaseState,
    media: &crate::contracts::MediaItem,
    recognized: bool,
) -> Result<Option<crate::contracts::MediaItem>, CommandError> {
    media_repository::record_probe_result(state, media, recognized)
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        path::{Path, PathBuf},
    };

    use chrono::{SecondsFormat, Utc};
    use serde_json::json;
    use uuid::Uuid;

    use crate::contracts::{
        AppSettings, CommandErrorCode, MediaItem, PlaybackLifecycle, SavePlaybackStateInput,
    };

    use super::{
        connection::DatabaseState, history_repository, media_repository, models,
        playback_repository, settings_repository,
    };

    struct TestDatabase {
        state: Option<DatabaseState>,
        path: PathBuf,
    }

    impl TestDatabase {
        fn new() -> Self {
            let path = std::env::temp_dir()
                .join(format!("luna-player-db-test-{}.sqlite3", Uuid::new_v4()));
            let state = DatabaseState::open_for_test(path.clone()).expect("test database");
            Self {
                state: Some(state),
                path,
            }
        }

        fn state(&self) -> &DatabaseState {
            self.state.as_ref().expect("test database state")
        }
    }

    impl Drop for TestDatabase {
        fn drop(&mut self) {
            self.state.take();
            let _ = fs::remove_file(&self.path);
            let _ = fs::remove_file(format!("{}-wal", self.path.display()));
            let _ = fs::remove_file(format!("{}-shm", self.path.display()));
        }
    }

    fn temp_media_path(extension: &str) -> PathBuf {
        std::env::temp_dir().join(format!("luna-history-{}.{}", Uuid::new_v4(), extension))
    }

    fn media(
        path: &Path,
        id: &str,
        size_bytes: u64,
        modified_at: &str,
        duration_ms: u64,
    ) -> MediaItem {
        serde_json::from_value(json!({
            "id": id,
            "canonicalPath": path.to_string_lossy(),
            "fileName": path.file_name().and_then(|name| name.to_str()).unwrap_or("video.mp4"),
            "extension": "mp4",
            "mediaType": "video",
            "sizeBytes": size_bytes,
            "modifiedAt": modified_at,
            "durationMs": duration_ms,
            "width": null,
            "height": null,
            "thumbnailKey": null,
            "available": true,
            "updatedAt": modified_at,
        }))
        .expect("media contract")
    }

    fn input(
        media: MediaItem,
        position_ms: u64,
        duration_ms: u64,
        completed: bool,
    ) -> SavePlaybackStateInput {
        serde_json::from_value(json!({
            "media": media,
            "positionMs": position_ms,
            "durationMs": duration_ms,
            "completed": completed,
            "lifecycle": "active",
            "lastAudioTrack": null,
            "lastSubtitleTrack": null,
        }))
        .expect("save playback contract")
    }

    fn real_media(id: &str, duration_ms: u64) -> (PathBuf, MediaItem) {
        let path = temp_media_path("mp4");
        let media = real_media_at(&path, id, duration_ms);
        (path, media)
    }

    fn real_media_at(path: &Path, id: &str, duration_ms: u64) -> MediaItem {
        fs::write(path, b"luna media fixture").expect("fixture file");
        let metadata = fs::metadata(path).expect("fixture metadata");
        let modified_at = metadata
            .modified()
            .ok()
            .and_then(models::system_time_to_timestamp)
            .expect("fixture modified time");
        media(path, id, metadata.len(), &modified_at, duration_ms)
    }

    fn cleanup_media(path: &Path) {
        let _ = fs::remove_file(path);
    }

    #[test]
    fn migration_is_idempotent_and_defaults_are_available() {
        let database = TestDatabase::new();
        let defaults = settings_repository::get(database.state()).expect("default settings");
        assert_eq!(defaults, AppSettings::default());

        let path = database.path.clone();
        drop(database);
        let reopened = DatabaseState::open_for_test(path.clone()).expect("reopen database");
        let migration_count: i64 = reopened
            .connection()
            .expect("connection")
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |row| {
                row.get(0)
            })
            .expect("migration count");
        assert_eq!(
            migration_count,
            i64::from(super::migrations::CURRENT_VERSION)
        );
        drop(reopened);
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(format!("{}-wal", path.display()));
        let _ = fs::remove_file(format!("{}-shm", path.display()));
    }

    #[test]
    fn save_upserts_media_and_replaces_changed_fingerprints() {
        let database = TestDatabase::new();
        let path = temp_media_path("mp4");
        let old = media(
            &path,
            "old-id",
            10,
            "2026-01-01T00:00:00.000000000Z",
            600_000,
        );
        let replacement = media(
            &path,
            "new-id",
            11,
            "2026-01-02T00:00:00.000000000Z",
            600_000,
        );

        playback_repository::save(database.state(), &input(old, 100_000, 600_000, false))
            .expect("old state");
        playback_repository::save(
            database.state(),
            &input(replacement, 200_000, 600_000, false),
        )
        .expect("replacement state");

        assert_eq!(
            media_repository::count(database.state()).expect("media count"),
            1
        );
        assert!(
            playback_repository::get_resume_row(database.state(), "old-id")
                .expect("old lookup")
                .is_none()
        );
        assert!(
            playback_repository::get_resume_row(database.state(), "new-id")
                .expect("new lookup")
                .is_some()
        );
    }

    #[test]
    fn marking_media_unavailable_preserves_history_and_other_rows() {
        let database = TestDatabase::new();
        let (stale_path, stale_media) = real_media("stale-id", 600_000);
        let (valid_path, valid_media) = real_media("valid-id", 600_000);

        let playback = playback_repository::save(
            database.state(),
            &input(stale_media, 120_000, 600_000, false),
        )
        .expect("playback history");
        media_repository::save_many(database.state(), &[valid_media]).expect("valid media");
        media_repository::mark_unavailable(database.state(), &["stale-id".to_owned()])
            .expect("stale row should be marked unavailable");

        assert_eq!(
            media_repository::count(database.state()).expect("media count"),
            2
        );
        let stale = playback_repository::get_resume_row(database.state(), "stale-id")
            .expect("stored history")
            .expect("history retained");
        assert!(!stale.media.available);
        assert_eq!(stale.playback.to_contract().unwrap(), playback);
        let valid_available: bool = database
            .state()
            .connection()
            .expect("connection")
            .query_row(
                "SELECT available FROM media_items WHERE id = 'valid-id'",
                [],
                |row| row.get(0),
            )
            .expect("valid availability");
        assert!(valid_available);

        cleanup_media(&stale_path);
        cleanup_media(&valid_path);
    }

    #[test]
    fn library_hides_deleted_folders_and_preserves_history_and_sessions() {
        let database = TestDatabase::new();
        let folder = temp_media_path("folder");
        fs::create_dir(&folder).expect("fixture folder");
        let path = folder.join("episode.mp4");
        let media = real_media_at(&path, "deleted-id", 600_000);
        let playback =
            playback_repository::save(database.state(), &input(media, 120_000, 600_000, false))
                .expect("playback history");
        let (valid_path, valid_media) = real_media("remaining-id", 600_000);
        media_repository::save_many(database.state(), &[valid_media]).expect("remaining media");
        assert_eq!(
            super::load_library_videos(database.state()).unwrap().len(),
            2
        );

        fs::remove_file(&path).expect("delete episode");
        fs::remove_dir(&folder).expect("delete folder");

        let library = super::load_library_videos(database.state()).expect("refresh library");
        assert_eq!(library.len(), 1);
        assert_eq!(library[0].id, "remaining-id");
        let stored = playback_repository::get_resume_row(database.state(), "deleted-id")
            .unwrap()
            .expect("history retained");
        assert!(!stored.media.available);
        let history = super::load_history(database.state()).expect("history after deletion");
        assert_eq!(history.len(), 1);
        assert!(!history[0].media.available);
        assert_eq!(history[0].playback, playback);
        let sessions: i64 = database
            .state()
            .connection()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM play_sessions WHERE media_id = 'deleted-id'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(sessions, 1);
        assert_eq!(media_repository::count(database.state()).unwrap(), 2);
        cleanup_media(&valid_path);
    }

    #[test]
    fn library_hides_moved_folders_and_restores_returned_files_with_their_resume_state() {
        let database = TestDatabase::new();
        let folder = temp_media_path("folder");
        let moved_folder = folder.with_extension("moved");
        fs::create_dir(&folder).expect("fixture folder");
        let path = folder.join("episode.mp4");
        let media = real_media_at(&path, "original-id", 600_000);
        let playback = playback_repository::save(
            database.state(),
            &input(media.clone(), 180_000, 600_000, false),
        )
        .expect("original playback");

        fs::rename(&folder, &moved_folder).expect("move fixture folder");
        assert!(super::load_library_videos(database.state())
            .unwrap()
            .is_empty());
        let mut moved_media = media;
        moved_media.id = "moved-id".to_owned();
        moved_media.canonical_path = moved_folder
            .join("episode.mp4")
            .to_string_lossy()
            .into_owned();
        media_repository::save_many(database.state(), &[moved_media]).expect("scan new location");
        let library = super::load_library_videos(database.state()).unwrap();
        assert_eq!(library.len(), 1);
        assert_eq!(library[0].id, "moved-id");
        let history = super::load_history(database.state()).unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].media.id, "original-id");
        assert!(!history[0].media.available);
        assert_eq!(history[0].playback, playback);

        fs::rename(&moved_folder, &folder).expect("restore original folder");
        let restored = super::load_library_videos(database.state()).unwrap();
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].id, "original-id");
        assert!(restored[0].available);
        assert_eq!(
            super::load_resume_state(database.state(), "original-id").unwrap(),
            Some(playback)
        );
        fs::remove_file(path).expect("remove fixture episode");
        fs::remove_dir(folder).expect("remove fixture folder");
    }

    #[test]
    fn library_does_not_restore_a_different_file_at_an_unavailable_path() {
        let database = TestDatabase::new();
        let (path, media) = real_media("replaced-id", 600_000);
        let playback =
            playback_repository::save(database.state(), &input(media, 240_000, 600_000, false))
                .expect("original playback");
        fs::remove_file(&path).expect("delete original file");
        assert!(super::load_library_videos(database.state())
            .unwrap()
            .is_empty());
        fs::write(&path, b"a different video with a different size").expect("replacement file");
        assert!(super::load_library_videos(database.state())
            .unwrap()
            .is_empty());
        let history = super::load_history(database.state()).unwrap();
        assert_eq!(history.len(), 1);
        assert!(!history[0].media.available);
        assert_eq!(history[0].playback, playback);
        cleanup_media(&path);
    }

    #[test]
    fn resume_completion_and_session_count_are_consistent() {
        let database = TestDatabase::new();
        let (path, media) = real_media("resume-id", 600_000);

        let first = playback_repository::save(
            database.state(),
            &input(media.clone(), 100_000, 600_000, false),
        )
        .expect("first save");
        let second = playback_repository::save(
            database.state(),
            &input(media.clone(), 200_000, 600_000, false),
        )
        .expect("second save");
        assert_eq!(first.play_count, 1);
        assert_eq!(second.play_count, 1);

        let resume = playback_repository::get_resume_state(database.state(), "resume-id")
            .expect("resume lookup")
            .expect("resume state");
        assert_eq!(resume.position_ms, 200_000);
        assert!(!resume.completed);

        let completed = playback_repository::save(
            database.state(),
            &input(media.clone(), 575_000, 600_000, false),
        )
        .expect("completion save");
        assert!(completed.completed);
        assert_eq!(completed.play_count, 1);

        let restarted =
            playback_repository::save(database.state(), &input(media, 0, 600_000, false))
                .expect("start over save");
        assert!(restarted.completed);
        assert_eq!(restarted.position_ms, 0);
        assert_eq!(restarted.play_count, 2);
        cleanup_media(&path);
    }

    #[test]
    fn finished_videos_keep_their_marker_and_latest_rewatch_position() {
        let database = TestDatabase::new();
        let (path, media) = real_media("rewatched-id", 600_000);
        playback_repository::save(
            database.state(),
            &input(media.clone(), 575_000, 600_000, true),
        )
        .expect("completed video");

        for position in [120_000, 0, 500, 240_000] {
            // Even an older client sending completed=false must not erase
            // the watched marker while updating the independent resume point.
            let saved = playback_repository::save(
                database.state(),
                &input(media.clone(), position, 600_000, false),
            )
            .expect("rewatch progress");
            let resumed = playback_repository::get_resume_state(database.state(), "rewatched-id")
                .unwrap()
                .unwrap();
            assert!(resumed.completed);
            assert_eq!(resumed.position_ms, position);
            assert_eq!(saved, resumed);
            if position <= 1_000 {
                assert_eq!(resumed.play_count, 2);
            }
        }
        cleanup_media(&path);
    }

    #[test]
    fn paused_and_closed_lifecycles_end_the_active_session_before_resume() {
        let database = TestDatabase::new();
        let (path, media) = real_media("lifecycle-id", 600_000);

        playback_repository::save(
            database.state(),
            &input(media.clone(), 100_000, 600_000, false),
        )
        .expect("active save");

        let mut paused = input(media.clone(), 120_000, 600_000, false);
        paused.lifecycle = PlaybackLifecycle::Paused;
        playback_repository::save(database.state(), &paused).expect("paused save");

        let active_sessions: i64 = database
            .state()
            .connection()
            .expect("connection")
            .query_row(
                "SELECT COUNT(*) FROM play_sessions
                 WHERE media_id = 'lifecycle-id' AND ended_at IS NULL",
                [],
                |row| row.get(0),
            )
            .expect("active session count");
        assert_eq!(active_sessions, 0);

        let resumed =
            playback_repository::save(database.state(), &input(media, 130_000, 600_000, false))
                .expect("resume save");
        assert_eq!(resumed.play_count, 2);
        cleanup_media(&path);
    }

    #[test]
    fn history_is_recent_first_and_remove_clear_preserve_catalog() {
        let database = TestDatabase::new();
        let (path_a, media_a) = real_media("history-a", 600_000);
        let (path_b, media_b) = real_media("history-b", 600_000);
        playback_repository::save(database.state(), &input(media_a, 100_000, 600_000, false))
            .expect("history a");
        playback_repository::save(database.state(), &input(media_b, 200_000, 600_000, false))
            .expect("history b");

        {
            let connection = database.state().connection().expect("connection");
            connection
                .execute(
                    "UPDATE playback_state SET last_played_at = CASE media_id
                        WHEN 'history-a' THEN '2026-01-01T00:00:00.000000000Z'
                        WHEN 'history-b' THEN '2026-01-02T00:00:00.000000000Z'
                    END",
                    [],
                )
                .expect("fixed history times");
        }

        let history = history_repository::get_history(database.state()).expect("history");
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].media.id, "history-b");
        assert_eq!(history[1].media.id, "history-a");

        history_repository::remove(database.state(), "history-b").expect("remove history");
        assert_eq!(
            history_repository::get_history(database.state())
                .expect("remaining")
                .len(),
            1
        );
        assert_eq!(
            media_repository::count(database.state()).expect("catalog count"),
            2
        );

        history_repository::clear(database.state()).expect("clear history");
        assert!(history_repository::get_history(database.state())
            .expect("empty history")
            .is_empty());
        assert_eq!(
            media_repository::count(database.state()).expect("catalog count"),
            2
        );
        cleanup_media(&path_a);
        cleanup_media(&path_b);
    }

    #[test]
    fn missing_files_are_marked_unavailable_and_have_no_resume() {
        let database = TestDatabase::new();
        let path = temp_media_path("mp4");
        let media = media(
            &path,
            "missing-id",
            10,
            "2026-01-01T00:00:00.000000000Z",
            600_000,
        );
        playback_repository::save(database.state(), &input(media, 100_000, 600_000, false))
            .expect("missing state");

        assert!(
            playback_repository::get_resume_state(database.state(), "missing-id")
                .expect("missing resume")
                .is_none()
        );
        let available: i64 = database
            .state()
            .connection()
            .expect("connection")
            .query_row(
                "SELECT available FROM media_items WHERE id = 'missing-id'",
                [],
                |row| row.get(0),
            )
            .expect("availability");
        assert_eq!(available, 0);
    }

    #[test]
    fn invalid_thumbnail_size_is_rejected_without_writing() {
        let database = TestDatabase::new();
        let mut settings = settings_repository::get(database.state()).expect("defaults");
        settings.thumbnail_size = 0;
        let error =
            settings_repository::save(database.state(), &settings).expect_err("invalid size");
        assert_eq!(error.code, CommandErrorCode::InvalidSettings);
        assert_eq!(
            settings_repository::get(database.state()).expect("defaults after rejection"),
            AppSettings::default()
        );
    }

    #[test]
    fn recycle_bin_visibility_applies_to_existing_catalog_and_playback_rows() {
        let database = TestDatabase::new();
        let state = database.state();
        let root = std::env::temp_dir().join(format!("luna-bin-{}", Uuid::new_v4()));
        let bin = root.join("$Recycle.Bin").join("S-1-5-21");
        fs::create_dir_all(&bin).unwrap();
        for (path, id) in [
            (root.join("$Recycle.Bin-trip.mp4"), "ordinary"),
            (bin.join("$R123.mp4"), "deleted"),
            (bin.join("$I123.mp4"), "metadata"),
        ] {
            let media = real_media_at(&path, id, 600_000);
            super::save_playback_state(state, &input(media, 75_000, 600_000, false)).unwrap();
        }
        let mut settings = settings_repository::get(state).unwrap();
        assert!(!settings.include_recycle_bin);
        for include in [false, true, false] {
            settings.include_recycle_bin = include;
            settings.last_folder = Some(bin.to_string_lossy().into_owned());
            settings_repository::save(state, &settings).unwrap();
            let reopened = DatabaseState::open_for_test(database.path.clone()).unwrap();
            assert_eq!(settings_repository::get(&reopened).unwrap(), settings);
            let mut ids: Vec<_> = super::load_library_videos(&reopened)
                .unwrap()
                .into_iter()
                .map(|item| item.id)
                .collect();
            ids.sort();
            let expected = if include {
                vec!["deleted", "ordinary"]
            } else {
                vec!["ordinary"]
            };
            assert_eq!(ids, expected);
            let home = super::load_home_sections(&reopened).unwrap();
            assert_eq!(home.last_opened_folder.is_some(), include);
            for rows in [
                super::load_history(&reopened).unwrap(),
                home.continue_watching,
                home.recently_played,
            ] {
                let mut ids: Vec<_> = rows.into_iter().map(|item| item.media.id).collect();
                ids.sort();
                assert_eq!(ids, expected);
            }
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn library_browse_mode_survives_reopen_and_other_preference_changes() {
        let database = TestDatabase::new();
        let mut settings = settings_repository::get(database.state()).unwrap();
        settings.library_browse_mode = crate::contracts::LibraryBrowseMode::All;
        settings_repository::save(database.state(), &settings).unwrap();
        settings.theme = crate::contracts::Theme::Dark;
        settings_repository::save(database.state(), &settings).unwrap();
        let reopened = DatabaseState::open_for_test(database.path.clone()).unwrap();
        assert_eq!(settings_repository::get(&reopened).unwrap(), settings);
        let mut legacy = serde_json::to_value(&settings).unwrap();
        legacy.as_object_mut().unwrap().remove("libraryBrowseMode");
        let legacy: AppSettings = serde_json::from_value(legacy).unwrap();
        assert_eq!(
            legacy.library_browse_mode,
            crate::contracts::LibraryBrowseMode::Folders
        );
    }

    #[test]
    fn equalizer_presets_custom_gains_and_reset_survive_database_reopen() {
        let database = TestDatabase::new();
        let mut settings = settings_repository::get(database.state()).unwrap();
        assert_eq!(settings.equalizer_gains, [0; 5]);
        for gains in [
            [6, 3, 0, 0, 0],
            [-3, -1, 3, 4, 0],
            [-12, -4, 2, 8, 12],
            [0; 5],
        ] {
            settings.equalizer_gains = gains;
            settings_repository::save(database.state(), &settings).unwrap();
            let reopened = DatabaseState::open_for_test(database.path.clone()).unwrap();
            assert_eq!(
                settings_repository::get(&reopened).unwrap().equalizer_gains,
                gains
            );
            // Other preferences can change without altering the restored curve.
            let mut restored = settings_repository::get(&reopened).unwrap();
            restored.theme = crate::contracts::Theme::Dark;
            settings_repository::save(&reopened, &restored).unwrap();
            assert_eq!(
                settings_repository::get(database.state())
                    .unwrap()
                    .equalizer_gains,
                gains
            );
        }
        let mut legacy = serde_json::to_value(&settings).unwrap();
        legacy.as_object_mut().unwrap().remove("equalizerGains");
        let legacy: AppSettings = serde_json::from_value(legacy).unwrap();
        assert_eq!(legacy.equalizer_gains, [0; 5]);
    }

    #[test]
    fn invalid_equalizer_gains_are_rejected_without_overwriting_saved_curve() {
        let database = TestDatabase::new();
        let mut settings = settings_repository::get(database.state()).unwrap();
        settings.equalizer_gains = [-3, -1, 7, 4, 0];
        settings_repository::save(database.state(), &settings).unwrap();
        for invalid in [-13, 13] {
            let mut invalid_settings = settings.clone();
            invalid_settings.equalizer_gains[4] = invalid;
            let error = settings_repository::save(database.state(), &invalid_settings).unwrap_err();
            assert_eq!(error.code, CommandErrorCode::InvalidSettings);
            assert_eq!(
                settings_repository::get(database.state()).unwrap(),
                settings
            );
        }
        for invalid in [
            serde_json::json!([0, 0, 0, 0]),
            serde_json::json!([0, 0, 0, 0, 0, 0]),
            serde_json::json!([0, 0, 0.5, 0, 0]),
        ] {
            let mut value = serde_json::to_value(&settings).unwrap();
            value["equalizerGains"] = invalid;
            assert!(serde_json::from_value::<AppSettings>(value).is_err());
        }
    }

    #[test]
    fn timestamp_format_is_utc_and_nano_stable() {
        let timestamp = Utc::now().to_rfc3339_opts(SecondsFormat::Nanos, true);
        assert!(timestamp.ends_with('Z'));
        assert!(timestamp.contains('T'));
    }
}
