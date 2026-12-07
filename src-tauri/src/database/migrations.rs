use rusqlite::Connection;

use crate::contracts::CommandError;

use super::database_error;

pub(crate) const CURRENT_VERSION: u32 = 10;

pub(crate) struct Migration {
    pub(crate) version: u32,
    pub(crate) sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        sql: include_str!("migrations/0001_initial.sql"),
    },
    Migration {
        version: 2,
        sql: include_str!("migrations/0002_directory_cache.sql"),
    },
    Migration {
        version: 3,
        sql: include_str!("migrations/0003_library_probe_cache.sql"),
    },
    Migration {
        version: 4,
        sql: include_str!("migrations/0004_library_browse_mode.sql"),
    },
    Migration {
        version: 5,
        sql: include_str!("migrations/0005_equalizer_preferences.sql"),
    },
    Migration {
        version: 6,
        sql: include_str!("migrations/0006_playback_audio_preferences.sql"),
    },
    Migration {
        version: 7,
        sql: include_str!("migrations/0007_upscale_preferences.sql"),
    },
    Migration {
        version: 8,
        sql: include_str!("migrations/0008_audio_cleanup_preferences.sql"),
    },
    Migration {
        version: 9,
        sql: include_str!("migrations/0009_recycle_bin_preference.sql"),
    },
    Migration {
        version: 10,
        sql: include_str!("migrations/0010_skip_animation_preference.sql"),
    },
];

pub(crate) fn run(connection: &mut Connection) -> Result<(), CommandError> {
    run_migrations(connection, MIGRATIONS)
}

fn run_migrations(
    connection: &mut Connection,
    migrations: &[Migration],
) -> Result<(), CommandError> {
    let transaction = connection
        .transaction()
        .map_err(|_| database_error("The database migration transaction could not start."))?;

    if transaction
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                applied_at TEXT NOT NULL
            );",
        )
        .is_err()
    {
        let _ = transaction.rollback();
        return Err(database_error(
            "The database migration table could not be created.",
        ));
    }

    let current_version = transaction
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|_| database_error("The database schema version could not be read."))?;

    if current_version < 0 || current_version > i64::from(CURRENT_VERSION) {
        let _ = transaction.rollback();
        return Err(database_error(
            "The local database was created by a newer Luna version.",
        ));
    }

    for migration in migrations {
        if i64::from(migration.version) <= current_version {
            continue;
        }

        if transaction.execute_batch(migration.sql).is_err() {
            let _ = transaction.rollback();
            return Err(database_error(format!(
                "Database migration {:04} failed.",
                migration.version
            )));
        }

        if transaction
            .execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
                rusqlite::params![migration.version, super::models::current_timestamp()],
            )
            .is_err()
        {
            let _ = transaction.rollback();
            return Err(database_error(format!(
                "Database migration {:04} could not be recorded.",
                migration.version
            )));
        }
    }

    transaction
        .commit()
        .map_err(|_| database_error("The database migrations could not be committed."))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::{Connection, OptionalExtension};

    #[test]
    fn skip_animation_defaults_to_on_when_upgrading() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection, &MIGRATIONS[..9]).unwrap();
        connection
            .execute("UPDATE app_settings SET theme = 'dark'", [])
            .unwrap();
        run(&mut connection).unwrap();
        let settings: (bool, String) = connection
            .query_row(
                "SELECT skip_animation, theme FROM app_settings WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(settings, (true, "dark".into()));
    }

    #[test]
    fn recycle_bin_is_off_when_upgrading_an_existing_library() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection, &MIGRATIONS[..8]).unwrap();
        connection
            .execute("UPDATE app_settings SET theme = 'dark'", [])
            .unwrap();
        run(&mut connection).unwrap();
        let settings: (bool, String) = connection
            .query_row(
                "SELECT include_recycle_bin, theme FROM app_settings WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(settings, (false, "dark".into()));
    }

    #[test]
    fn library_browse_upgrade_preserves_existing_preferences() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection, &MIGRATIONS[..3]).unwrap();
        connection.execute("UPDATE app_settings SET last_opened_media = 'C:\\Videos\\music.mp4', theme = 'dark' WHERE id = 1", []).unwrap();
        run(&mut connection).unwrap();
        let settings: (String, String, String) = connection.query_row(
            "SELECT last_opened_media, theme, library_browse_mode FROM app_settings WHERE id = 1", [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).unwrap();
        assert_eq!(
            settings,
            (
                "C:\\Videos\\music.mp4".into(),
                "dark".into(),
                "folders".into()
            )
        );
    }

    #[test]
    fn equalizer_upgrade_defaults_to_flat_without_changing_existing_preferences() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection, &MIGRATIONS[..4]).unwrap();
        connection.execute("UPDATE app_settings SET last_opened_media = 'C:\\Videos\\music.mp4', theme = 'dark', library_browse_mode = 'all' WHERE id = 1", []).unwrap();
        run(&mut connection).unwrap();
        // Running migrations again must preserve any newly saved curve as well.
        let before: (String, String, String, String) = connection.query_row(
            "SELECT last_opened_media, theme, library_browse_mode, equalizer_gains FROM app_settings WHERE id = 1", [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        ).unwrap();
        assert_eq!(
            before,
            (
                "C:\\Videos\\music.mp4".into(),
                "dark".into(),
                "all".into(),
                "[0,0,0,0,0]".into()
            )
        );
        connection
            .execute(
                "UPDATE app_settings SET equalizer_gains = '[-3,-1,7,4,0]' WHERE id = 1",
                [],
            )
            .unwrap();
        run(&mut connection).unwrap();
        let gains: String = connection
            .query_row(
                "SELECT equalizer_gains FROM app_settings WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(gains, "[-3,-1,7,4,0]");
    }

    #[test]
    fn a_failed_migration_rolls_back_every_statement() {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        let migrations = [Migration {
            version: 99,
            sql: "CREATE TABLE rollback_probe (id INTEGER); THIS IS NOT VALID SQL;",
        }];

        assert!(run_migrations(&mut connection, &migrations).is_err());

        let schema_exists: Option<i64> = connection
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
                [],
                |row| row.get(0),
            )
            .optional()
            .expect("schema lookup");
        let probe_exists: Option<i64> = connection
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rollback_probe'",
                [],
                |row| row.get(0),
            )
            .optional()
            .expect("probe lookup");

        assert!(schema_exists.is_none());
        assert!(probe_exists.is_none());
    }

    #[test]
    fn audio_upgrade_defaults_and_constraints_preserve_existing_settings() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection, &MIGRATIONS[..5]).unwrap();
        connection
            .execute(
                "UPDATE app_settings SET theme = 'dark', equalizer_gains = '[1,2,3,4,5]'",
                [],
            )
            .unwrap();
        run(&mut connection).unwrap();
        let defaults: (i64, i64) = connection
            .query_row(
                "SELECT volume, last_non_zero_volume FROM playback_audio_preferences",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(defaults, (100, 100));
        connection
            .execute(
                "UPDATE playback_audio_preferences SET volume = 0, last_non_zero_volume = 160",
                [],
            )
            .unwrap();
        for sql in [
            "UPDATE playback_audio_preferences SET volume = 201",
            "UPDATE playback_audio_preferences SET volume = -1",
            "UPDATE playback_audio_preferences SET last_non_zero_volume = 0",
        ] {
            assert!(connection.execute(sql, []).is_err());
        }
        run(&mut connection).unwrap();
        let saved: (i64, i64) = connection
            .query_row(
                "SELECT volume, last_non_zero_volume FROM playback_audio_preferences",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(saved, (0, 160));
        let settings: (String, String) = connection
            .query_row(
                "SELECT theme, equalizer_gains FROM app_settings",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(settings, ("dark".into(), "[1,2,3,4,5]".into()));
    }

    #[test]
    fn upscale_upgrade_defaults_to_off_and_preserves_existing_settings() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection, &MIGRATIONS[..6]).unwrap();
        connection
            .execute(
                "UPDATE app_settings SET theme = 'light', equalizer_gains = '[-3,-1,3,4,0]' WHERE id = 1",
                [],
            )
            .unwrap();
        run(&mut connection).unwrap();
        let row: (String, String, String) = connection
            .query_row(
                "SELECT theme, equalizer_gains, upscale_preset FROM app_settings WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(row, ("light".into(), "[-3,-1,3,4,0]".into(), "off".into()));

        for allowed in ["off", "balanced", "auto"] {
            connection
                .execute(
                    "UPDATE app_settings SET upscale_preset = ?1 WHERE id = 1",
                    [allowed],
                )
                .unwrap();
        }
        assert!(connection
            .execute(
                "UPDATE app_settings SET upscale_preset = 'sharp' WHERE id = 1",
                [],
            )
            .is_err());

        connection
            .execute(
                "UPDATE app_settings SET upscale_preset = 'auto' WHERE id = 1",
                [],
            )
            .unwrap();
        run(&mut connection).unwrap();
        let preserved: String = connection
            .query_row(
                "SELECT upscale_preset FROM app_settings WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(preserved, "auto");
    }

    #[test]
    fn audio_cleanup_upgrade_defaults_to_off_and_preserves_existing_settings() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection, &MIGRATIONS[..7]).unwrap();
        connection
            .execute(
                "UPDATE app_settings SET theme = 'dark', upscale_preset = 'balanced' WHERE id = 1",
                [],
            )
            .unwrap();
        run(&mut connection).unwrap();
        let row: (String, String, i64, i64) = connection
            .query_row(
                "SELECT theme, upscale_preset, audio_noise_reduction, audio_dialogue_clarity FROM app_settings WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(row, ("dark".into(), "balanced".into(), 0, 0));

        assert!(connection
            .execute(
                "UPDATE app_settings SET audio_noise_reduction = 2 WHERE id = 1",
                [],
            )
            .is_err());
    }
}
