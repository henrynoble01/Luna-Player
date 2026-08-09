use crate::contracts::{CommandError, DirectorySnapshot};
use rusqlite::params;

use super::{connection::DatabaseState, database_error, models::current_timestamp};

pub(crate) fn get(
    state: &DatabaseState,
    canonical_path: &str,
    options_json: &str,
    fingerprint: &str,
) -> Result<Option<DirectorySnapshot>, CommandError> {
    let connection = state.connection()?;
    let cached: Option<String> = connection
        .query_row(
            "SELECT snapshot_json FROM directory_cache
             WHERE canonical_path = ?1 AND options_json = ?2 AND fingerprint = ?3",
            params![canonical_path, options_json, fingerprint],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| database_error("The directory cache could not be read."))?;

    cached
        .map(|value| {
            serde_json::from_str(&value)
                .map_err(|_| database_error("The directory cache contained invalid data."))
        })
        .transpose()
}

pub(crate) fn put(
    state: &DatabaseState,
    canonical_path: &str,
    options_json: &str,
    fingerprint: &str,
    snapshot: &DirectorySnapshot,
) -> Result<(), CommandError> {
    let snapshot_json = serde_json::to_string(snapshot)
        .map_err(|_| database_error("The directory cache could not be serialized."))?;
    let connection = state.connection()?;
    connection
        .execute(
            "INSERT INTO directory_cache
             (canonical_path, options_json, fingerprint, snapshot_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(canonical_path, options_json) DO UPDATE SET
                fingerprint = excluded.fingerprint,
                snapshot_json = excluded.snapshot_json,
                updated_at = excluded.updated_at",
            params![
                canonical_path,
                options_json,
                fingerprint,
                snapshot_json,
                current_timestamp()
            ],
        )
        .map_err(|_| database_error("The directory cache could not be saved."))?;
    Ok(())
}

use rusqlite::OptionalExtension;
