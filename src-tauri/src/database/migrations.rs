use rusqlite::Connection;

use crate::contracts::CommandError;

use super::database_error;

pub(crate) const CURRENT_VERSION: u32 = 3;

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
}
